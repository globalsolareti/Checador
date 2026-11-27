# Genera los íconos PNG de la app. Uso (desde la carpeta checador):
#   powershell -ExecutionPolicy Bypass -File pwa\generar-iconos.ps1
Add-Type -AssemblyName System.Drawing
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path

function New-Icono([int]$tam, [double]$escala, [string]$archivo) {
  $bmp = New-Object System.Drawing.Bitmap $tam, $tam
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.ColorTranslator]::FromHtml('#14161a'))
  $c = $tam / 2.0
  $r = $tam * 0.36 * $escala
  $grosor = [single]($tam * 0.075 * $escala)
  $blanco = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), $grosor
  $g.DrawEllipse($blanco, [single]($c - $r), [single]($c - $r), [single](2 * $r), [single](2 * $r))
  $naranja = New-Object System.Drawing.Pen ([System.Drawing.ColorTranslator]::FromHtml('#ff4a1c')), $grosor
  $naranja.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $naranja.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $naranja.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  # Palomita (mismas proporciones que el SVG de la app: 7.5,12.5 → 10.5,15.5 → 16.5,9 en una caja de 24)
  $k = 2 * $r / 20.0
  $pt = { param($x, $y) New-Object System.Drawing.PointF ([single]($c + ($x - 12) * $k)), ([single]($c + ($y - 12) * $k)) }
  $g.DrawLines($naranja, [System.Drawing.PointF[]]@((& $pt 7.5 12.5), (& $pt 10.5 15.5), (& $pt 16.5 9)))
  $bmp.Save((Join-Path $dir $archivo), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

New-Icono 192 1.0 'icon-192.png'
New-Icono 512 1.0 'icon-512.png'
New-Icono 512 0.78 'icon-maskable-512.png'   # contenido dentro de la zona segura (80 %)
New-Icono 180 0.95 'apple-touch-icon.png'
Write-Output 'Iconos generados.'
