param(
  [switch]$Lan,
  [int]$Port = 0
)

$ErrorActionPreference = 'Stop'
try {
  [Console]::InputEncoding  = [System.Text.Encoding]::UTF8
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $OutputEncoding = [System.Text.Encoding]::UTF8
} catch {}
try {
  $Host.UI.RawUI.WindowTitle = if ($Lan) { '挥拍教练（局域网模式）' } else { '挥拍教练' }
} catch {}

$RootDir = Split-Path -Parent $PSScriptRoot
$WebRoot = Join-Path $RootDir 'web'
if ($Port -le 0) {
  if ($env:PORT -match '^\d+$') { $Port = [int]$env:PORT } else { $Port = 8765 }
}

if (-not (Test-Path -LiteralPath (Join-Path $WebRoot 'index.html'))) {
  Write-Host '错误：找不到 web\index.html，请确认已完整解压整个项目文件夹后再运行。' -ForegroundColor Red
  exit 1
}

function Join-IfSet([string]$Base, [string]$Child) {
  if ([string]::IsNullOrWhiteSpace($Base)) { return $null }
  return Join-Path $Base $Child
}

function Test-TcpOpen([int]$CheckPort, [int]$TimeoutMs = 120) {
  foreach ($addr in @('127.0.0.1', '::1')) {
    $ip = [System.Net.IPAddress]::Parse($addr)
    $client = New-Object System.Net.Sockets.TcpClient($ip.AddressFamily)
    try {
      $iar = $client.BeginConnect($ip, $CheckPort, $null, $null)
      if ($iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)) {
        $client.EndConnect($iar)
        return $true
      }
    } catch {
    } finally {
      $client.Close()
    }
  }
  return $false
}

function Get-PortState([int]$CheckPort) {
  if (-not (Test-TcpOpen -CheckPort $CheckPort)) { return 'free' }
  foreach ($probeUrl in @("http://localhost:$CheckPort/", "http://127.0.0.1:$CheckPort/")) {
    try {
      $req = [System.Net.HttpWebRequest]::Create($probeUrl)
      $req.Proxy = $null
      $req.Timeout = 800
      $req.ReadWriteTimeout = 800
      $resp = $req.GetResponse()
      try {
        $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $html = $reader.ReadToEnd()
        $reader.Close()
        if ($html -match '挥拍教练') { return 'app' }
        return 'busy'
      } finally {
        $resp.Close()
      }
    } catch {}
  }
  return 'busy'
}

function Find-Browser {
  $regKeys = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe'
  )
  foreach ($key in $regKeys) {
    try {
      $p = (Get-ItemProperty -Path $key -ErrorAction Stop).'(default)'
      if ($p) {
        $p = $p.Trim('"')
        if (Test-Path -LiteralPath $p) { return $p }
      }
    } catch {}
  }

  $candidates = @(
    (Join-IfSet $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-IfSet ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-IfSet $env:LocalAppData 'Google\Chrome\Application\chrome.exe'),
    (Join-IfSet ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
    (Join-IfSet $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
  )
  foreach ($p in $candidates) {
    if ($p -and (Test-Path -LiteralPath $p)) { return $p }
  }
  return $null
}

function Open-AppUrl([string]$Url) {
  $browser = Find-Browser
  try {
    if ($browser) {
      Start-Process -FilePath $browser -ArgumentList $Url | Out-Null
    } else {
      Start-Process -FilePath $Url | Out-Null
    }
  } catch {
    Write-Host "无法自动打开浏览器，请手动在 Chrome 或 Edge 中打开：$Url" -ForegroundColor Yellow
  }
}

function Find-Node18 {
  $candidates = New-Object System.Collections.Generic.List[string]
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { [void]$candidates.Add($cmd.Source) }
  foreach ($p in @(
    (Join-IfSet $env:ProgramFiles 'nodejs\node.exe'),
    (Join-IfSet ${env:ProgramFiles(x86)} 'nodejs\node.exe'),
    (Join-IfSet $env:LocalAppData 'Programs\nodejs\node.exe'),
    (Join-IfSet $env:NVM_SYMLINK 'node.exe'),
    (Join-IfSet $env:VOLTA_HOME 'bin\node.exe'),
    (Join-IfSet $env:USERPROFILE 'scoop\shims\node.exe')
  )) {
    if ($p -and (Test-Path -LiteralPath $p) -and -not $candidates.Contains($p)) {
      [void]$candidates.Add($p)
    }
  }
  foreach ($exe in $candidates) {
    try {
      $ver = (& $exe -v 2>$null)
      if ($ver -match '^v(\d+)' -and [int]$Matches[1] -ge 18) { return $exe }
    } catch {}
  }
  return $null
}

function Resolve-StaticFile([string]$BaseDir, [string]$UrlPath) {
  try {
    $clean = [System.Uri]::UnescapeDataString($UrlPath)
    if ([string]::IsNullOrEmpty($clean) -or $clean -eq '/') {
      $rel = 'index.html'
    } else {
      $rel = $clean.TrimStart('/').Replace('/', '\')
    }
    $baseFull = [System.IO.Path]::GetFullPath($BaseDir)
    if (-not $baseFull.EndsWith('\')) { $baseFull += '\' }
    $full = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($baseFull, $rel))
    if (-not $full.StartsWith($baseFull, [System.StringComparison]::OrdinalIgnoreCase)) { return $null }
    if (-not [System.IO.File]::Exists($full)) { return $null }
    return $full
  } catch {
    return $null
  }
}

function Get-MimeType([string]$FilePath) {
  switch ([System.IO.Path]::GetExtension($FilePath).ToLowerInvariant()) {
    '.html' { return 'text/html; charset=utf-8' }
    '.js'   { return 'text/javascript; charset=utf-8' }
    '.mjs'  { return 'text/javascript; charset=utf-8' }
    '.css'  { return 'text/css; charset=utf-8' }
    '.json' { return 'application/json; charset=utf-8' }
    '.wasm' { return 'application/wasm' }
    '.svg'  { return 'image/svg+xml' }
    '.png'  { return 'image/png' }
    default { return 'application/octet-stream' }
  }
}

function Start-TcpFallbackServer([string]$StaticRoot, [int]$ListenPort) {
  $tcp = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $ListenPort)
  $tcp.Start()
  $url = "http://localhost:$ListenPort/"
  Write-Host "已启动内置本地服务（无需 Node.js）：$url" -ForegroundColor Green
  Write-Host '正在打开浏览器……关闭此窗口即可停止服务。'
  Open-AppUrl $url

  try {
    while ($true) {
      if (-not $tcp.Pending()) {
        Start-Sleep -Milliseconds 15
        continue
      }
      $client = $tcp.AcceptTcpClient()
      try {
        $client.ReceiveTimeout = 3000
        $client.SendTimeout = 10000
        $stream = $client.GetStream()
        $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
        $reqLine = $reader.ReadLine()
        if ([string]::IsNullOrEmpty($reqLine)) { continue }
        while ($true) {
          $h = $reader.ReadLine()
          if ([string]::IsNullOrEmpty($h)) { break }
        }
        $parts = $reqLine.Split(' ')
        $method = if ($parts.Length -ge 1) { $parts[0] } else { 'GET' }
        $rawTarget = if ($parts.Length -ge 2) { $parts[1] } else { '/' }
        $qIdx = $rawTarget.IndexOf('?')
        $urlPath = if ($qIdx -ge 0) { $rawTarget.Substring(0, $qIdx) } else { $rawTarget }

        $file = Resolve-StaticFile -BaseDir $StaticRoot -UrlPath $urlPath
        if ($file) {
          $bytes = [System.IO.File]::ReadAllBytes($file)
          $mime = Get-MimeType $file
          $cache = if ($file -match '\.(wasm|task)$') { 'max-age=604800' } else { 'no-cache' }
          $hdr = "HTTP/1.1 200 OK`r`nContent-Type: $mime`r`nContent-Length: $($bytes.Length)`r`nCache-Control: $cache`r`nConnection: close`r`n`r`n"
          $hdrBytes = [System.Text.Encoding]::ASCII.GetBytes($hdr)
          $stream.Write($hdrBytes, 0, $hdrBytes.Length)
          if ($method -ne 'HEAD' -and $bytes.Length -gt 0) {
            $stream.Write($bytes, 0, $bytes.Length)
          }
        } else {
          $hdr = "HTTP/1.1 404 Not Found`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: 3`r`nConnection: close`r`n`r`n404"
          $hdrBytes = [System.Text.Encoding]::ASCII.GetBytes($hdr)
          $stream.Write($hdrBytes, 0, $hdrBytes.Length)
        }
        $stream.Flush()
      } catch {
      } finally {
        $client.Close()
      }
    }
  } finally {
    $tcp.Stop()
  }
}

function Start-BuiltinServer([string]$StaticRoot, [int]$ListenPort) {
  $listener = New-Object System.Net.HttpListener
  $listener.Prefixes.Add("http://localhost:$ListenPort/")
  try {
    $listener.Start()
  } catch {
    $listener.Close()
    Start-TcpFallbackServer -StaticRoot $StaticRoot -ListenPort $ListenPort
    return
  }

  $url = "http://localhost:$ListenPort/"
  Write-Host "已启动内置本地服务（无需 Node.js）：$url" -ForegroundColor Green
  Write-Host '正在打开浏览器……关闭此窗口即可停止服务。'
  Open-AppUrl $url

  try {
    while ($listener.IsListening) {
      $iar = $listener.BeginGetContext($null, $null)
      while (-not $iar.AsyncWaitHandle.WaitOne(200)) {}
      $ctx = $listener.EndGetContext($iar)
      $res = $ctx.Response
      try {
        $file = Resolve-StaticFile -BaseDir $StaticRoot -UrlPath $ctx.Request.Url.AbsolutePath
        if ($file) {
          $bytes = [System.IO.File]::ReadAllBytes($file)
          $res.StatusCode = 200
          $res.ContentType = Get-MimeType $file
          $res.AddHeader('Cache-Control', $(if ($file -match '\.(wasm|task)$') { 'max-age=604800' } else { 'no-cache' }))
          $res.ContentLength64 = $bytes.Length
          if ($ctx.Request.HttpMethod -ne 'HEAD' -and $bytes.Length -gt 0) {
            $res.OutputStream.Write($bytes, 0, $bytes.Length)
          }
        } else {
          $notFound = [System.Text.Encoding]::UTF8.GetBytes('404')
          $res.StatusCode = 404
          $res.ContentType = 'text/plain; charset=utf-8'
          $res.ContentLength64 = $notFound.Length
          $res.OutputStream.Write($notFound, 0, $notFound.Length)
        }
      } catch {
      } finally {
        try { $res.OutputStream.Close() } catch {}
        try { $res.Close() } catch {}
      }
    }
  } finally {
    try { $listener.Stop() } catch {}
    try { $listener.Close() } catch {}
  }
}

# ---------- 1. 检查端口状态 ----------
if (-not $Lan) {
  $state = Get-PortState -CheckPort $Port
  if ($state -eq 'app') {
    $url = "http://localhost:$Port/"
    Write-Host "挥拍教练已在运行，正在为你打开浏览器：$url" -ForegroundColor Green
    Open-AppUrl $url
    Start-Sleep -Seconds 2
    exit 0
  }
  while ($state -eq 'busy' -and $Port -lt 8800) {
    $Port++
    $state = Get-PortState -CheckPort $Port
    if ($state -eq 'app') {
      $url = "http://localhost:$Port/"
      Write-Host "挥拍教练已在运行，正在为你打开浏览器：$url" -ForegroundColor Green
      Open-AppUrl $url
      Start-Sleep -Seconds 2
      exit 0
    }
  }
} else {
  while ((Test-TcpOpen -CheckPort $Port) -or (Test-TcpOpen -CheckPort ($Port + 1))) {
    $Port += 2
    if ($Port -gt 8800) { break }
  }
}

# ---------- 2. 优先使用 Node.js 18+ ----------
$nodeExe = Find-Node18

if ($Lan -and -not $nodeExe) {
  Write-Host ''
  Write-Host '「局域网给手机用」需要开启 HTTPS 服务，当前电脑未检测到 Node.js 18 以上版本。' -ForegroundColor Yellow
  Write-Host '提示：如果只在这台电脑本机用，无需安装任何软件，直接双击「打开挥拍教练.bat」即可。' -ForegroundColor Cyan
  Write-Host ''
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if ($winget) {
    $ans = Read-Host '是否现在通过 Windows 自带的 winget 一键安装 Node.js LTS？输入 Y 回车安装，直接回车退出'
    if ($ans -match '^[Yy]') {
      Write-Host '正在安装 Node.js LTS，请稍候……' -ForegroundColor Green
      & winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
      $nodeExe = Find-Node18
      if (-not $nodeExe) {
        Write-Host '安装已完成，请重新双击「打开挥拍教练-局域网.bat」启动。' -ForegroundColor Green
        Read-Host '按回车键退出'
        exit 0
      }
    } else {
      exit 0
    }
  } else {
    Write-Host '请先前往官网下载安装 Node.js（选 LTS 长期支持版）：https://nodejs.org/' -ForegroundColor White
    $ans = Read-Host '输入 Y 回车直接打开下载页，或直接回车退出'
    if ($ans -match '^[Yy]') { Open-AppUrl 'https://nodejs.org/' }
    exit 0
  }
}

if ($nodeExe) {
  $env:PORT = "$Port"
  $argList = if ($Lan) { @('serve.mjs', '--lan') } else { @('serve.mjs') }

  Write-Host ''
  Write-Host '正在启动挥拍教练……' -ForegroundColor Green
  $proc = Start-Process -FilePath $nodeExe -ArgumentList $argList -WorkingDirectory $RootDir -NoNewWindow -PassThru
  try {
    $ready = $false
    $readyPort = if ($Lan) { $Port + 1 } else { $Port }
    for ($i = 0; $i -lt 50; $i++) {
      if ($proc.HasExited) { break }
      if (Test-TcpOpen -CheckPort $readyPort -TimeoutMs 120) {
        $ready = $true
        break
      }
      Start-Sleep -Milliseconds 150
    }

    if ($proc.HasExited) {
      Write-Host "服务启动失败（退出码 $($proc.ExitCode)）。" -ForegroundColor Red
      exit 1
    }

    if ($ready) {
      Write-Host ''
      if ($Lan) {
        Write-Host '手机/其他设备连同一 Wi-Fi 后，用浏览器打开上方打印的 https 地址。' -ForegroundColor Cyan
        Write-Host '首次访问会提示「连接不安全/自签证书」，点击「高级 → 继续访问」即可。' -ForegroundColor Cyan
        Write-Host '关闭此窗口即可停止服务。'
      } else {
        $url = "http://localhost:$Port/"
        Write-Host "正在打开浏览器：$url" -ForegroundColor Green
        Write-Host '关闭此窗口即可停止服务。'
        Open-AppUrl $url
      }
    }

    while (-not $proc.WaitForExit(200)) {}
  } finally {
    if ($proc -and -not $proc.HasExited) {
      try { $proc.Kill() } catch {}
    }
  }
  exit 0
}

# ---------- 3. 无 Node.js 时：本机模式自动启用内置零依赖服务 ----------
Write-Host ''
Start-BuiltinServer -StaticRoot $WebRoot -ListenPort $Port
