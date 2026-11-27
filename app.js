// Checador — app instalable. Habla con Apps Script por doPost y guarda una cola en IndexedDB cuando no hay señal.
(() => {
  const API = window.CHECADOR.API;
  const MAX_TURNO_H = window.CHECADOR.HORAS_MAX_TURNO || 16;
  const $ = id => document.getElementById(id);
  let st = {};
  let timer = null;

  // ───────── Reloj y estado de red ─────────
  const tick = () => {
    const d = new Date();
    $('reloj').textContent = d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
    $('fecha').textContent = d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
  };
  tick(); setInterval(tick, 10000);
  const pintarRed = () => {
    const on = navigator.onLine;
    $('red').classList.toggle('sin', !on);
    $('redTxt').textContent = on ? 'Con conexión' : 'Sin conexión: puedes registrar igual';
  };
  pintarRed();

  // ───────── IndexedDB: cola de registros por enviar ─────────
  let dbP = null;
  const db = () => dbP || (dbP = new Promise((ok, mal) => {
    const r = indexedDB.open('checador', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('cola', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  }));
  const tx = (modo, fn) => db().then(d => new Promise((ok, mal) => {
    const t = d.transaction('cola', modo);
    const req = fn(t.objectStore('cola'));
    t.oncomplete = () => ok(req && req.result);
    t.onerror = () => mal(t.error);
  }));
  const cola = {
    todos: () => tx('readonly', s => s.getAll()),
    poner: reg => tx('readwrite', s => s.put(reg)),
    quitar: id => tx('readwrite', s => s.delete(id))
  };

  // ───────── Perfiles locales (para entrar sin señal; nunca guardan el PIN) ─────────
  const perfiles = {
    leer: () => { try { return JSON.parse(localStorage.getItem('chk_perfiles') || '{}'); } catch (e) { return {}; } },
    get: num => perfiles.leer()[num] || null,
    set: (num, datos) => {
      const t = perfiles.leer();
      t[num] = Object.assign(t[num] || {}, datos);
      try { localStorage.setItem('chk_perfiles', JSON.stringify(t)); } catch (e) {}
    }
  };
  const hex = buf => Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  const verificadorPin = async (pin, sal) => {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(sal), iterations: 150000 }, k, 256));
  };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));

  // ───────── Servidor ─────────
  class SinRed extends Error {}
  const api = async (accion, datos, ms = 40000) => {
    if (!navigator.onLine) throw new SinRed('sin red');
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    let res;
    try {
      res = await fetch(API, { method: 'POST', redirect: 'follow', signal: ctl.signal,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ accion }, datos)) });
    } catch (e) { throw new SinRed('sin red'); } finally { clearTimeout(t); }
    let j;
    try { j = await res.json(); } catch (e) { throw new SinRed('respuesta inválida'); }
    if (!j.ok) { const e = new Error(j.error || 'Error del servidor.'); e.codigo = j.codigo || ''; throw e; }
    return j.data;
  };

  // ───────── Pantallas ─────────
  try { const n = localStorage.getItem('checador_num'); if (n) $('num').value = n; } catch (e) {}
  const err = m => { $('error').textContent = m || ''; };
  const ver = id => { ['paso1', 'paso2', 'paso3', 'semana', 'correccion', 'acuerdo'].forEach(p => $(p).classList.toggle('oculto', p !== id)); err(''); };
  const ocupado = (btn, si) => {
    if (si) { btn.disabled = true; btn.dataset.t = btn.textContent; btn.textContent = 'Un momento…'; }
    else { btn.textContent = btn.dataset.t || btn.textContent; btn.disabled = false; }
  };

  const validar = () => {
    const avisoOk = $('aviso').classList.contains('oculto') || $('acepto').checked;
    if (!$('paso2').classList.contains('oculto')) $('btnReg').disabled = !(st.foto && st.lat != null && avisoOk);
  };
  const ponerTipo = tipo => {
    st.siguiente = tipo;
    $('tipoTxt').textContent = tipo;
    $('btnReg').textContent = tipo === 'ENTRADA' ? 'Registrar entrada' : 'Registrar salida';
    $('selEnt').setAttribute('aria-pressed', String(tipo === 'ENTRADA'));
    $('selSal').setAttribute('aria-pressed', String(tipo === 'SALIDA'));
  };
  const sugerirTipo = p => {
    if (p && p.ultTipo === 'ENTRADA' && p.ultIso && (Date.now() - new Date(p.ultIso)) / 36e5 < MAX_TURNO_H) return 'SALIDA';
    return 'ENTRADA';
  };

  const pedirGPS = () => {
    const box = $('gps');
    box.className = 'estado'; $('gpsTxt').textContent = 'Obteniendo ubicación…';
    if (!navigator.geolocation) { box.className = 'estado mal'; $('gpsTxt').textContent = 'Este navegador no permite ubicación.'; return; }
    navigator.geolocation.getCurrentPosition(p => {
      st.lat = p.coords.latitude; st.lng = p.coords.longitude; st.acc = p.coords.accuracy;
      box.className = 'estado ok';
      $('gpsTxt').textContent = 'Ubicación lista (±' + Math.round(st.acc) + ' m)';
      validar();
    }, () => {
      box.className = 'estado mal';
      $('gpsTxt').textContent = 'Activa la ubicación y permite el acceso. Toca aquí para reintentar.';
    }, { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 });
  };

  const reducir = file => new Promise((ok, mal) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 720, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      ok(c.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => mal(new Error('No se pudo leer la foto.'));
    img.src = url;
  });

  const reiniciar = () => {
    clearTimeout(timer);
    st = {};
    $('pin').value = ''; $('foto').value = ''; $('acepto').checked = false;
    $('preview').hidden = true; $('fotoTxt').textContent = 'Tomar selfie'; $('fotoLbl').classList.remove('lista');
    $('btnSemana').classList.add('oculto'); $('btnListo').className = 'primario';
    ver('paso1');
  };

  const irPaso2 = () => {
    $('nombre').textContent = st.nombre;
    $('modoOff').classList.toggle('oculto', st.modo !== 'offline');
    ponerTipo(st.siguiente);
    $('aviso').classList.toggle('oculto', !!st.avisoAceptado);
    ver('paso2');
    validar();
    pedirGPS();
  };

  // ───────── Paso 1: número + PIN ─────────
  const intentosLocales = num => {
    try { const x = JSON.parse(localStorage.getItem('chk_int_' + num) || '{"n":0,"t":0}'); return Date.now() - x.t > 9e5 ? { n: 0, t: 0 } : x; }
    catch (e) { return { n: 0, t: 0 }; }
  };
  $('btnCont').addEventListener('click', async () => {
    const num = $('num').value.trim(), pin = $('pin').value.trim();
    if (!num || !pin) { err('Escribe tu número de empleado y tu PIN.'); return; }
    ocupado($('btnCont'), true);
    try {
      const r = await api('buscarEmpleado', { num, pin }, 25000);
      const sal = uuid();
      perfiles.set(r.num, { nombre: r.nombre, token: r.tokenOffline, ultTipo: r.ultTipo, ultIso: r.ultIso,
        aviso: !!r.avisoAceptado, sal, verif: await verificadorPin(pin, sal) });
      st = { modo: 'linea', num: r.num, pin, nombre: r.nombre, siguiente: r.siguiente, avisoAceptado: r.avisoAceptado };
      irPaso2();
    } catch (e) {
      if (!(e instanceof SinRed)) { err(e.message); return; }
      // Sin señal: se valida el PIN contra el verificador guardado en este celular.
      const p = perfiles.get(num);
      if (!p || !p.token || !p.verif) {
        err('No hay señal. Para registrar sin conexión debes haber entrado al menos una vez con señal en este celular.');
        return;
      }
      const ints = intentosLocales(num);
      if (ints.n >= 5) { err('Demasiados intentos. Espera 15 minutos.'); return; }
      if (await verificadorPin(pin, p.sal) !== p.verif) {
        try { localStorage.setItem('chk_int_' + num, JSON.stringify({ n: ints.n + 1, t: Date.now() })); } catch (x) {}
        err('Número de empleado o PIN incorrecto.');
        return;
      }
      try { localStorage.removeItem('chk_int_' + num); } catch (x) {}
      st = { modo: 'offline', num, nombre: p.nombre, token: p.token, siguiente: sugerirTipo(p), avisoAceptado: p.aviso };
      irPaso2();
    } finally {
      ocupado($('btnCont'), false);
    }
  });
  $('pin').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnCont').click(); });
  $('selEnt').addEventListener('click', () => ponerTipo('ENTRADA'));
  $('selSal').addEventListener('click', () => ponerTipo('SALIDA'));

  // ───────── Paso 2: GPS + selfie + registrar ─────────
  $('gps').addEventListener('click', () => { if ($('gps').classList.contains('mal')) pedirGPS(); });
  $('acepto').addEventListener('change', validar);
  $('foto').addEventListener('change', e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    reducir(f).then(d => {
      st.foto = d;
      $('preview').src = d; $('preview').hidden = false;
      $('fotoTxt').textContent = 'Repetir selfie'; $('fotoLbl').classList.add('lista');
      validar();
    }).catch(x => err(x.message));
  });

  const mostrarListo = (r, offline) => {
    try { localStorage.setItem('checador_num', st.num); } catch (e) {}
    $('paso3').classList.toggle('off', offline);
    $('okTipo').textContent = (r.tipo === 'ENTRADA' ? 'Entrada' : 'Salida') + (offline ? ' guardada sin conexión' : ' registrada');
    $('okHora').textContent = r.hora;
    $('okSitio').textContent = offline
      ? st.nombre + ' · Abre la app cuando tengas señal para enviarlo. Con la app cerrada no se envía.'
      : r.nombre + ' · ' + r.sitio + ' · ' + r.fecha;
    const flag = $('okFlag');
    const fuera = !offline && !r.dentro;
    flag.classList.toggle('oculto', !fuera);
    flag.textContent = fuera ? 'Registrado fuera del sitio (a ' + r.distancia + ' m). RH lo revisará.' : '';
    ver('paso3');
    timer = setTimeout(reiniciar, 15000);
  };

  const encolar = async (base, tipo) => {
    const p = perfiles.get(st.num) || {};
    const ahora = new Date();
    await cola.poner(Object.assign({}, base, { num: st.num, token: st.token || p.token, tipo, tsDispositivo: ahora.toISOString(), error: '' }));
    perfiles.set(st.num, { ultTipo: tipo, ultIso: ahora.toISOString(), aviso: p.aviso || !!base.aceptaAviso });
    pintarCola();
    mostrarListo({ tipo, hora: ahora.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) }, true);
  };

  $('btnReg').addEventListener('click', async () => {
    const base = { id: uuid(), lat: st.lat, lng: st.lng, acc: st.acc, foto: st.foto, ua: navigator.userAgent, aceptaAviso: $('acepto').checked };
    ocupado($('btnReg'), true);
    try {
      if (st.modo === 'offline') { await encolar(base, st.siguiente); return; }
      try {
        const r = await api('registrar', Object.assign({ num: st.num, pin: st.pin, tipoEsperado: st.siguiente }, base));
        perfiles.set(st.num, { ultTipo: r.tipo, ultIso: r.iso, aviso: true });
        mostrarListo(r, false);
        sincronizar();
        buscarSemana();
      } catch (e) {
        // Si la señal se cae a medio envío, se guarda con el MISMO id: si el servidor sí lo había recibido, lo descarta como duplicado.
        if (e instanceof SinRed) await encolar(base, st.siguiente);
        else err(e.message);
      }
    } catch (e) {
      err('No se pudo guardar en el celular: ' + e.message);
    } finally {
      ocupado($('btnReg'), false);
      validar();
    }
  });
  $('btnCancel').addEventListener('click', reiniciar);
  $('btnListo').addEventListener('click', reiniciar);

  // ───────── Aceptación semanal ─────────
  const hm = min => (min == null || min === '') ? '—' : Math.floor(min / 60) + ':' + String(Math.round(min % 60)).padStart(2, '0');
  const diaCorto = f => new Date(f + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' });

  // Orden: acuerdos (definen cómo se miden las horas) → correcciones de RH (cambian registros) → resumen semanal.
  const cargarPendientes = async () => {
    const cred = { num: st.num, pin: st.pin };
    st.acus = await api('acuerdosPendientes', cred, 30000) || [];
    st.corrs = st.acus.length ? [] : (await api('correccionesPendientes', cred, 30000) || []);
    st.semana = st.acus.length || st.corrs.length ? null : await api('semanaPendiente', cred, 30000);
  };
  const hayPendiente = () => st.acus.length || st.corrs.length || st.semana;
  const mostrarSiguiente = () => {
    if (st.acus.length) mostrarAcuerdo(st.acus[0]);
    else if (st.corrs.length) mostrarCorreccion(st.corrs[0]);
    else if (st.semana) mostrarSemana(st.semana);
  };
  const buscarSemana = async () => {
    if (!st.pin) return;
    try {
      await cargarPendientes();
      if (!hayPendiente() || $('paso3').classList.contains('oculto')) return;
      clearTimeout(timer); // no se reinicia solo mientras tenga algo por revisar
      $('btnSemana').textContent = st.acus.length ? 'Revisar mi acuerdo de jornada'
        : st.corrs.length ? (st.corrs.length > 1 ? 'Revisar correcciones de RH (' + st.corrs.length + ')' : 'Revisar corrección de RH')
        : (st.semana.pendientes > 1 ? 'Revisar mis semanas (' + st.semana.pendientes + ')' : 'Revisar mi semana');
      $('btnSemana').classList.remove('oculto');
      $('btnListo').className = 'sec';
    } catch (e) { /* si falla, se le pedirá en su siguiente registro */ }
  };
  // Después de cada respuesta: lo siguiente pendiente, o la pantalla de "gracias".
  const despuesDeResponder = async (titulo) => {
    try { await cargarPendientes(); } catch (e) { st.acus = []; st.corrs = []; st.semana = null; }
    if (hayPendiente()) { mostrarSiguiente(); return; }
    $('okTipo').textContent = titulo;
    $('okHora').textContent = ''; $('okFlag').classList.add('oculto');
    $('okSitio').textContent = 'Gracias. Quedó registrado con fecha y hora.';
    $('btnSemana').classList.add('oculto'); $('btnListo').className = 'primario';
    ver('paso3');
    timer = setTimeout(reiniciar, 10000);
  };

  const mostrarAcuerdo = a => {
    $('acuSub').textContent = 'Vigente desde el ' + diaCorto(a.vigente) + ' · propuesto por RH';
    $('acuDias').textContent = a.diasTexto;
    $('acuHorario').textContent = a.entrada + ' a ' + a.salida + (a.descansoMin ? ' · descanso ' + a.descansoMin + ' min' : '');
    $('acuTipo').textContent = { DIURNA: 'Diurna', NOCTURNA: 'Nocturna', MIXTA: 'Mixta' }[a.tipo] + ' · ' + a.horasDia + ' h al día';
    $('acuSemana').textContent = a.horasSemana + ' h';
    $('acuNotas').textContent = a.notas; $('acuNotasBox').classList.toggle('oculto', !a.notas);
    $('acuRechazo').classList.add('oculto'); $('acuTxt').value = ''; $('btnAcuRechazo').classList.remove('oculto');
    ver('acuerdo');
    window.scrollTo(0, 0);
  };
  const responderAcu = async (respuesta, btn) => {
    ocupado(btn, true);
    try {
      await api('responderAcuerdo', { num: st.num, pin: st.pin, id: st.acus[0].id, respuesta, comentario: $('acuTxt').value }, 30000);
      await despuesDeResponder(respuesta === 'ACEPTA' ? 'Acuerdo aceptado' : 'Respuesta enviada a RH');
    } catch (e) {
      err(e instanceof SinRed ? 'Sin conexión. Inténtalo cuando tengas señal.' : e.message);
    } finally { ocupado(btn, false); }
  };
  $('btnAcuAcepto').addEventListener('click', () => responderAcu('ACEPTA', $('btnAcuAcepto')));
  $('btnAcuRechazo').addEventListener('click', () => { $('acuRechazo').classList.remove('oculto'); $('btnAcuRechazo').classList.add('oculto'); $('acuTxt').focus(); });
  $('btnAcuEnviar').addEventListener('click', () => {
    if ($('acuTxt').value.trim().length < 5) { err('Escribe por qué no estás de acuerdo.'); return; }
    responderAcu('RECHAZA', $('btnAcuEnviar'));
  });
  $('btnAcuLuego').addEventListener('click', reiniciar);

  const tipoTxt = t => t === 'ENTRADA' ? 'Entrada' : 'Salida';
  const valTxt = v => v ? tipoTxt(v.tipo) + ' · ' + diaCorto(v.fecha) + ' · ' + String(v.hora).slice(0, 5) : 'No había registro';
  const mostrarCorreccion = c => {
    $('corSub').textContent = { MODIFICAR: 'Cambiar un registro', ANULAR: 'Anular un registro', AGREGAR: 'Agregar un registro que faltó' }[c.accion] +
      (st.corrs.length > 1 ? ' · ' + st.corrs.length + ' por revisar' : '');
    $('corAntes').textContent = valTxt(c.antes);
    $('corNuevo').textContent = c.accion === 'ANULAR' ? 'Sin efecto (se anula)' : valTxt(c.nuevo);
    $('corMotivo').textContent = c.motivo;
    $('corRechazo').classList.add('oculto'); $('corTxt').value = ''; $('btnCorRechazo').classList.remove('oculto');
    ver('correccion');
    window.scrollTo(0, 0);
  };
  const responderCorr = async (respuesta, btn) => {
    const c = st.corrs[0];
    ocupado(btn, true);
    try {
      await api('responderCorreccion', { num: st.num, pin: st.pin, id: c.id, respuesta, comentario: $('corTxt').value }, 30000);
      await despuesDeResponder(respuesta === 'ACEPTA' ? 'Corrección aceptada' : 'Respuesta enviada a RH');
    } catch (e) {
      err(e instanceof SinRed ? 'Sin conexión. Inténtalo cuando tengas señal.' : e.message);
    } finally { ocupado(btn, false); }
  };
  $('btnCorAcepto').addEventListener('click', () => responderCorr('ACEPTA', $('btnCorAcepto')));
  $('btnCorRechazo').addEventListener('click', () => { $('corRechazo').classList.remove('oculto'); $('btnCorRechazo').classList.add('oculto'); $('corTxt').focus(); });
  $('btnCorEnviar').addEventListener('click', () => {
    if ($('corTxt').value.trim().length < 5) { err('Escribe por qué no estás de acuerdo.'); return; }
    responderCorr('RECHAZA', $('btnCorEnviar'));
  });
  $('btnCorLuego').addEventListener('click', reiniciar);

  const mostrarSemana = s => {
    $('semSub').textContent = 'Del ' + diaCorto(s.semana) + ' al ' + diaCorto(s.hasta) +
      (s.cambio ? ' · RH hizo cambios desde tu última revisión' : '');
    $('semDias').replaceChildren(...s.dias.map(d => {
      const tr = document.createElement('tr');
      const celda = (txt, cls) => { const td = document.createElement('td'); if (cls) td.className = cls; td.textContent = txt; return td; };
      const c1 = celda(diaCorto(d.fecha));
      if (d.obs) { const o = document.createElement('span'); o.className = 'obs'; o.textContent = d.obs; c1.append(o); }
      tr.append(c1, celda(d.entrada || '—'), celda(d.salida || '—'), celda(d.minutos ? hm(d.minutos) : '—', 'n'));
      return tr;
    }));
    $('semOrd').textContent = hm(s.minOrdinarios);
    $('semDoble').textContent = hm(s.minExtra100);
    $('semTriple').textContent = hm(s.minExtra200);
    $('objecion').classList.add('oculto'); $('objTxt').value = '';
    $('btnObjeto').classList.remove('oculto');
    ver('semana');
    window.scrollTo(0, 0);
  };

  const responder = async (respuesta, btn) => {
    const s = st.semana;
    ocupado(btn, true);
    try {
      await api('responderSemana', { num: st.num, pin: st.pin, semana: s.semana, hash: s.hash, respuesta,
        comentario: $('objTxt').value, ua: navigator.userAgent }, 30000);
      await despuesDeResponder(respuesta === 'ACEPTA' ? 'Resumen aceptado' : 'Objeción enviada a RH');
    } catch (e) {
      err(e instanceof SinRed ? 'Sin conexión. Inténtalo cuando tengas señal.' : e.message);
    } finally { ocupado(btn, false); }
  };

  $('btnSemana').addEventListener('click', mostrarSiguiente);
  $('btnAcepto').addEventListener('click', () => responder('ACEPTA', $('btnAcepto')));
  $('btnObjeto').addEventListener('click', () => { $('objecion').classList.remove('oculto'); $('btnObjeto').classList.add('oculto'); $('objTxt').focus(); });
  $('btnEnviarObj').addEventListener('click', () => {
    if ($('objTxt').value.trim().length < 5) { err('Escribe qué está mal en tu resumen.'); return; }
    responder('OBJETA', $('btnEnviarObj'));
  });
  $('btnLuego').addEventListener('click', reiniciar);

  // ───────── Envío de la cola ─────────
  const pintarCola = async () => {
    let l = [];
    try { l = await cola.todos(); } catch (e) {}
    $('cola').classList.toggle('oculto', !l.length);
    if (!l.length) return;
    const conError = l.filter(x => x.error);
    $('colaTxt').textContent = (l.length === 1 ? '1 registro por enviar.' : l.length + ' registros por enviar.') +
      (navigator.onLine ? '' : ' Se enviarán cuando abras la app con señal.');
    $('colaErr').replaceChildren(...conError.map(x => {
      const li = document.createElement('li');
      li.textContent = '#' + x.num + ' ' + x.tipo + ' ' + new Date(x.tsDispositivo).toLocaleString('es-MX') + ': ' + x.error;
      return li;
    }));
  };

  let enviando = false;
  const sincronizar = async (manual) => {
    if (enviando || !navigator.onLine) return;
    enviando = true;
    try {
      const l = (await cola.todos()).sort((a, b) => a.tsDispositivo < b.tsDispositivo ? -1 : 1);
      for (const x of l) {
        if (x.error && !manual) continue; // los rechazados solo se reintentan a mano
        try {
          await api('registrarOffline', x);
          await cola.quitar(x.id);
        } catch (e) {
          if (e instanceof SinRed) break;
          if (e.codigo === 'OCUPADO') continue;
          x.error = e.message;
          await cola.poner(x);
        }
      }
    } catch (e) { /* se reintenta en el siguiente ciclo */ }
    enviando = false;
    pintarCola();
  };
  $('btnSync').addEventListener('click', () => { if (!navigator.onLine) { err('Sigue sin haber señal.'); return; } sincronizar(true); });
  window.addEventListener('online', () => { pintarRed(); sincronizar(); });
  window.addEventListener('offline', pintarRed);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sincronizar(); });
  setInterval(sincronizar, 60000);
  pintarCola().then(() => sincronizar());

  // ───────── Instalación ─────────
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  const instalada = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  let promptInstalar = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); promptInstalar = e;
    if (!instalada) $('btnInstalar').classList.remove('oculto');
  });
  $('btnInstalar').addEventListener('click', async () => {
    if (!promptInstalar) return;
    promptInstalar.prompt();
    await promptInstalar.userChoice;
    promptInstalar = null; $('btnInstalar').classList.add('oculto');
  });
  if (!instalada && /iphone|ipad|ipod/i.test(navigator.userAgent)) {
    $('instalar').textContent = 'Para instalarla en iPhone: abre esta página en Safari, toca Compartir y luego "Agregar a inicio".';
    $('instalar').classList.remove('oculto');
  }
})();
