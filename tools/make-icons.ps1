# Draws the app icons (house with a cold-spot pin) into icons/. Run from the project root:
#   powershell -ExecutionPolicy Bypass -File tools/make-icons.ps1
Add-Type -AssemblyName System.Drawing

function New-Icon([int]$size, [string]$path, [double]$scale, [bool]$rounded) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)

    $bg = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(29, 43, 58))
    if ($rounded) {
        $r = $size * 0.22
        $gp = New-Object System.Drawing.Drawing2D.GraphicsPath
        $gp.AddArc(0, 0, $r * 2, $r * 2, 180, 90)
        $gp.AddArc($size - $r * 2, 0, $r * 2, $r * 2, 270, 90)
        $gp.AddArc($size - $r * 2, $size - $r * 2, $r * 2, $r * 2, 0, 90)
        $gp.AddArc(0, $size - $r * 2, $r * 2, $r * 2, 90, 90)
        $gp.CloseFigure()
        $g.FillPath($bg, $gp)
    } else {
        $g.FillRectangle($bg, 0, 0, $size, $size)
    }

    # Work in a 100x100 design space, centred and scaled.
    $u = $size * $scale / 100.0
    $o = ($size - 100 * $u) / 2
    function P([double]$x, [double]$y) { New-Object System.Drawing.PointF ([float]($o + $x * $u)), ([float]($o + $y * $u)) }

    $white = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), ([float](6 * $u))
    $white.LineJoin = 'Round'; $white.StartCap = 'Round'; $white.EndCap = 'Round'
    # House: roof and body
    $g.DrawLines($white, [System.Drawing.PointF[]]@((P 14 48), (P 50 18), (P 86 48)))
    $g.DrawLines($white, [System.Drawing.PointF[]]@((P 24 40), (P 24 84), (P 76 84), (P 76 40)))
    # Floor line (2 floors)
    $thin = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(150, 255, 255, 255)), ([float](3.5 * $u))
    $g.DrawLine($thin, (P 24 62), (P 76 62))

    # Cold-spot pin
    $blue = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(90, 170, 240))
    $g.FillEllipse($blue, [float]($o + 53 * $u), [float]($o + 36 * $u), [float](18 * $u), [float](18 * $u))
    $ring = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(29, 43, 58)), ([float](3 * $u))
    $g.DrawEllipse($ring, [float]($o + 53 * $u), [float]($o + 36 * $u), [float](18 * $u), [float](18 * $u))

    $g.Dispose()
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
}

$dir = Join-Path (Get-Location) 'icons'
New-Item -ItemType Directory -Force $dir | Out-Null
New-Icon 192 (Join-Path $dir 'icon-192.png') 0.92 $true
New-Icon 512 (Join-Path $dir 'icon-512.png') 0.92 $true
# Maskable: full-bleed background, artwork inside the central safe zone.
New-Icon 512 (Join-Path $dir 'icon-maskable-512.png') 0.66 $false
Write-Output 'Icons written.'
