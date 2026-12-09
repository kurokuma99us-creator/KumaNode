#Requires -Version 5.1
# Builds KumaNode.exe (local launcher: runs the server from this checkout), or with -Remote builds
# dist-remote/KumaNodeRemote.exe (remote workbench: connects to a KumaNode server elsewhere and manages kn).
param([string]$OutputPath = '', [switch]$Remote)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$LauncherDir = Join-Path $ProjectRoot 'launcher'
$CacheDir = Join-Path $LauncherDir '.cache'
$WebView2Version = '1.0.2903.40'
$WebView2Dir = Join-Path $CacheDir ("webview2-$WebView2Version")
$EmbeddedDir = Join-Path $CacheDir 'embedded'
$IconPath = Join-Path $CacheDir 'kumanode.ico'
$DefaultOutput = if ($Remote) { Join-Path $ProjectRoot 'dist-remote\KumaNodeRemote.exe' } else { Join-Path $ProjectRoot 'KumaNode.exe' }
$OutputExe = if ($OutputPath) { $OutputPath } else { $DefaultOutput }
New-Item -ItemType Directory -Force -Path (Split-Path $OutputExe -Parent) | Out-Null

$CscPath = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $CscPath)) {
    throw "Cannot find Windows .NET Framework C# compiler at $CscPath"
}

New-Item -ItemType Directory -Force -Path $CacheDir, $WebView2Dir, $EmbeddedDir | Out-Null

$CoreDll = Join-Path $WebView2Dir 'lib\net462\Microsoft.Web.WebView2.Core.dll'
$WinFormsDll = Join-Path $WebView2Dir 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'
$NativeLoaderDll = Join-Path $WebView2Dir 'runtimes\win-x64\native\WebView2Loader.dll'

# Reuse sibling KP WebView2 cache if already present on disk
$SiblingCache = Join-Path (Split-Path $ProjectRoot -Parent) ("KumaPlatform-PTY\launcher\.cache\webview2-$WebView2Version")
if (-not ((Test-Path $CoreDll) -and (Test-Path $WinFormsDll) -and (Test-Path $NativeLoaderDll))) {
    if (Test-Path (Join-Path $SiblingCache 'lib\net462\Microsoft.Web.WebView2.Core.dll')) {
        Write-Host "Reusing local WebView2 $WebView2Version cache..."
        Copy-Item -Path (Join-Path $SiblingCache '*') -Destination $WebView2Dir -Recurse -Force
    } else {
        $NupkgPath = Join-Path $CacheDir ("microsoft.web.webview2.$WebView2Version.zip")
        if (-not (Test-Path $NupkgPath)) {
            $NugetUrl = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$WebView2Version/microsoft.web.webview2.$WebView2Version.nupkg"
            Write-Host "Downloading Microsoft.Web.WebView2 $WebView2Version from NuGet..."
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest -Uri $NugetUrl -OutFile $NupkgPath -UseBasicParsing
        }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = [System.IO.Compression.ZipFile]::OpenRead($NupkgPath)
        try {
            foreach ($entry in $zip.Entries) {
                if ([string]::IsNullOrEmpty($entry.Name)) { continue }
                $dest = Join-Path $WebView2Dir $entry.FullName
                $destDir = Split-Path $dest -Parent
                if (-not (Test-Path $destDir)) { New-Item -ItemType Directory -Force -Path $destDir | Out-Null }
                [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
            }
        } finally {
            $zip.Dispose()
        }
    }
}

foreach ($req in @($CoreDll, $WinFormsDll, $NativeLoaderDll)) {
    if (-not (Test-Path $req)) { throw "Missing WebView2 assembly: $req" }
}

function Compress-ToGzip {
    param([string]$SourcePath, [string]$TargetPath)
    $srcBytes = [System.IO.File]::ReadAllBytes($SourcePath)
    $outStream = [System.IO.File]::Create($TargetPath)
    try {
        $gz = New-Object System.IO.Compression.GZipStream($outStream, [System.IO.Compression.CompressionLevel]::Optimal)
        try { $gz.Write($srcBytes, 0, $srcBytes.Length) } finally { $gz.Dispose() }
    } finally { $outStream.Dispose() }
}

$CoreGz = Join-Path $EmbeddedDir 'Microsoft.Web.WebView2.Core.dll.gz'
$WinFormsGz = Join-Path $EmbeddedDir 'Microsoft.Web.WebView2.WinForms.dll.gz'
$LoaderGz = Join-Path $EmbeddedDir 'WebView2Loader.dll.gz'

Compress-ToGzip -SourcePath $CoreDll -TargetPath $CoreGz
Compress-ToGzip -SourcePath $WinFormsDll -TargetPath $WinFormsGz
Compress-ToGzip -SourcePath $NativeLoaderDll -TargetPath $LoaderGz

# Generate multi-resolution KumaNode .ico matching public/kumanode-icon.svg
Add-Type -AssemblyName System.Drawing
$sizes = @(16, 24, 32, 48, 64, 256)
$pngImages = New-Object 'System.Collections.Generic.List[byte[]]'

function Draw-KumaNodeIcon([System.Drawing.Graphics]$g, [float]$sz) {
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.ScaleTransform([float]($sz / 64.0), [float]($sz / 64.0))

    $r = 14.0; $d = 28.0
    $bgPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $bgPath.AddArc(2, 2, $d, $d, 180, 90)
    $bgPath.AddArc(62 - $d, 2, $d, $d, 270, 90)
    $bgPath.AddArc(62 - $d, 62 - $d, $d, $d, 0, 90)
    $bgPath.AddArc(2, 62 - $d, $d, $d, 90, 90)
    $bgPath.CloseFigure()

    $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(36, 43, 56))
    $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(122, 162, 247), 2.4)
    $g.FillPath($bgBrush, $bgPath)
    $g.DrawPath($borderPen, $bgPath)
    $bgBrush.Dispose(); $borderPen.Dispose(); $bgPath.Dispose()

    $edgePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(188, 198, 216), 3.0)
    $edgePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $edgePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawLine($edgePen, 20.0, 20.0, 44.0, 20.0)
    $g.DrawLine($edgePen, 20.0, 20.0, 20.0, 44.0)
    $g.DrawLine($edgePen, 20.0, 20.0, 44.0, 44.0)
    $edgePen.Dispose()

    $blue = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(122, 162, 247))
    $teal = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(86, 204, 184))
    $amber = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(234, 179, 84))
    $g.FillEllipse($blue, 13.0, 13.0, 14.0, 14.0)
    $g.FillEllipse($teal, 38.0, 14.0, 12.0, 12.0)
    $g.FillEllipse($amber, 37.0, 37.0, 14.0, 14.0)
    $g.FillEllipse($blue, 14.0, 38.0, 12.0, 12.0)
    $blue.Dispose(); $teal.Dispose(); $amber.Dispose()
}

foreach ($sz in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap($sz, $sz)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
        Draw-KumaNodeIcon $g $sz
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $pngImages.Add($ms.ToArray())
        $ms.Dispose()
    } finally { $g.Dispose(); $bmp.Dispose() }
}

$icoStream = [System.IO.File]::Create($IconPath)
$bw = New-Object System.IO.BinaryWriter($icoStream)
try {
    $bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]$sizes.Count)
    $offset = 6 + ($sizes.Count * 16)
    for ($i = 0; $i -lt $sizes.Count; $i++) {
        $sz = $sizes[$i]; $data = $pngImages[$i]
        $dimByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
        $bw.Write($dimByte); $bw.Write($dimByte); $bw.Write([byte]0); $bw.Write([byte]0)
        $bw.Write([UInt16]1); $bw.Write([UInt16]32)
        $bw.Write([UInt32]$data.Length); $bw.Write([UInt32]$offset)
        $offset += $data.Length
    }
    foreach ($data in $pngImages) { $bw.Write($data) }
} finally { $bw.Dispose(); $icoStream.Dispose() }

if ($Remote) {
    # The remote workbench reuses the launcher's logging, native helpers, icons and embedded WebView2 loading.
    $Shared = @('ConfigAndEnv.cs', 'EmbeddedAssets.cs', 'LauncherLog.cs', 'NativeMethods.cs') | ForEach-Object { Join-Path $LauncherDir $_ }
    $Sources = @($Shared) + @(Get-ChildItem -Path (Join-Path $LauncherDir 'remote') -Filter '*.cs' | Sort-Object Name | ForEach-Object { $_.FullName })
} else {
    $Sources = Get-ChildItem -Path $LauncherDir -Filter '*.cs' | Sort-Object Name | ForEach-Object { $_.FullName }
}
$CscArgs = @(
    '/nologo'
    '/target:winexe'
    '/platform:x64'
    '/optimize+'
    '/utf8output'
    ("/win32icon:$IconPath")
    ("/win32manifest:" + (Join-Path $LauncherDir 'app.manifest'))
    '/r:System.dll'
    '/r:System.Core.dll'
    '/r:System.Drawing.dll'
    '/r:System.Net.Http.dll'
    '/r:System.Web.Extensions.dll'
    '/r:System.Windows.Forms.dll'
    ("/r:$CoreDll")
    ("/r:$WinFormsDll")
    ("/resource:$CoreGz,KumaNode.Embedded.Microsoft.Web.WebView2.Core.dll.gz")
    ("/resource:$WinFormsGz,KumaNode.Embedded.Microsoft.Web.WebView2.WinForms.dll.gz")
    ("/resource:$LoaderGz,KumaNode.Embedded.WebView2Loader.dll.gz")
    ("/out:$OutputExe")
) + $Sources

Write-Host ("Compiling " + (Split-Path $OutputExe -Leaf) + " with csc.exe...")
& $CscPath @CscArgs
if ($LASTEXITCODE -ne 0) { throw "csc.exe failed with exit code $LASTEXITCODE" }

$exeInfo = Get-Item $OutputExe
$sizeKb = [Math]::Round($exeInfo.Length / 1024, 1)
Write-Host "Built $OutputExe ($sizeKb KB)"
