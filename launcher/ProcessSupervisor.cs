using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace KumaNodeLauncher
{
    internal enum ServicePhase
    {
        Idle,
        Checking,
        Installing,
        Building,
        Starting,
        Running,
        Stopping,
        Error
    }

    internal sealed class LaunchToolchain
    {
        public Dictionary<string, string> DotEnv { get; set; }
        public string NodePath { get; set; }
        public string NpmPath { get; set; }
    }

    internal sealed class ProcessSupervisor : IDisposable
    {
        private readonly string _projectRoot;
        private readonly string _logsDirectory;
        private readonly SemaphoreSlim _lifecycleLock = new SemaphoreSlim(1, 1);
        private readonly HttpClient _httpClient;
        private readonly BuildRunner _buildRunner;
        private readonly List<DateTime> _recentCrashes = new List<DateTime>();
        private static readonly int[] BackoffSeconds = new int[] { 2, 5, 10 };

        private NativeMethods.ProcessJob _serverJob;
        private Process _serverProcess;
        private CancellationTokenSource _operationCts;
        private int _requestGeneration;
        private int _pendingRebuild;
        private volatile bool _intentionalStop;
        private volatile bool _disposed;
        private string _lastStderrSummary;

        public ServicePhase Phase { get; private set; }
        public string PhaseMessage { get; private set; }
        public string LastError { get; private set; }
        public bool PortConflictDetected { get; private set; }
        public bool WebView2Available { get; private set; }
        public string WebView2Version { get; private set; }
        public int Port { get; private set; }
        public string LogsDirectory { get { return _logsDirectory; } }

        public string BaseUrl
        {
            get { return string.Format("http://127.0.0.1:{0}/", Port); }
        }

        public event Action<string> LogReceived
        {
            add { LauncherLog.LineAppended += value; }
            remove { LauncherLog.LineAppended -= value; }
        }

        public event Action<ServicePhase, string> PhaseChanged;
        public event Action<string, string, bool> BalloonRequested;
        public event Action ServerReady;

        public ProcessSupervisor(string projectRoot)
        {
            _projectRoot = projectRoot;
            Port = LauncherConfig.DefaultPort;
            Phase = ServicePhase.Idle;
            PhaseMessage = "準備就緒";
            _logsDirectory = Path.Combine(LauncherConfig.GetDataDirectory(projectRoot), "logs");
            Directory.CreateDirectory(_logsDirectory);
            _httpClient = new HttpClient();
            _httpClient.Timeout = TimeSpan.FromSeconds(3);
            _buildRunner = new BuildRunner(projectRoot);
            LauncherLog.Open(_logsDirectory);
        }

        public string[] GetLogSnapshot() { return LauncherLog.Snapshot(); }
        public void ClearMemoryLogs() { LauncherLog.ClearMemory(); }
        public void AppendLog(string source, string message) { LauncherLog.Append(source, message); }

        private void SetPhase(ServicePhase phase, string message)
        {
            Phase = phase;
            PhaseMessage = message;
            Action<ServicePhase, string> handler = PhaseChanged;
            if (handler != null) handler(phase, message);
        }

        private void NotifyBalloon(string title, string message, bool isError)
        {
            Action<string, string, bool> handler = BalloonRequested;
            if (handler != null) handler(title, message, isError);
        }

        public Task<bool> StartAsync()
        {
            return StartOrRestartInternalAsync(false, false);
        }

        public Task<bool> RestartAsync(bool forceRebuild)
        {
            return StartOrRestartInternalAsync(forceRebuild, false);
        }

        public async Task<bool> InstallGlobalCliAsync()
        {
            string npmPath = BuildRunner.FindExecutableOnPath("npm.cmd") ?? BuildRunner.FindExecutableOnPath("npm.exe");
            if (string.IsNullOrEmpty(npmPath))
            {
                NotifyBalloon("安裝全域 kn 失敗", "找不到 npm.cmd，請確認 Node.js 已加入 PATH。", true);
                return false;
            }
            Dictionary<string, string> dotEnv = LauncherConfig.LoadDotEnv(_projectRoot);
            AppendLog("LAUNCHER", "正在執行 npm link 註冊全域 kn 命令…");
            int code = await _buildRunner.RunStepAsync(npmPath, "link", dotEnv, CancellationToken.None).ConfigureAwait(false);
            if (code == 0)
            {
                AppendLog("LAUNCHER", "已成功安裝全域 kn 命令。");
                NotifyBalloon("全域 kn 命令已就緒", "現在可在任意外部 Agent 客戶端或終端直接使用 kn 指令。", false);
                return true;
            }
            AppendLog("ERROR", "npm link 失敗（退出碼 " + code + "）");
            NotifyBalloon("安裝全域 kn 失敗", "請檢視日誌了解 npm link 失敗原因。", true);
            return false;
        }

        private async Task<bool> StartOrRestartInternalAsync(bool forceRebuild, bool isCrashRecovery)
        {
            if (_disposed) return false;

            // The newest request wins: cancel the operation in flight (killing a running build)
            // instead of queueing behind it, and let older waiters bail out once they get the lock.
            // A rebuild asked for by any superseded request is carried over to the winner.
            int myGeneration = Interlocked.Increment(ref _requestGeneration);
            if (forceRebuild) Interlocked.Exchange(ref _pendingRebuild, 1);
            if (RequestCancelActiveOperation())
            {
                AppendLog("LAUNCHER", "收到新的啟動要求，正在中止進行中的作業…");
            }

            await _lifecycleLock.WaitAsync().ConfigureAwait(false);
            try
            {
                if (_disposed) return false;
                if (myGeneration != Volatile.Read(ref _requestGeneration)) return false;
                bool rebuild = Interlocked.Exchange(ref _pendingRebuild, 0) == 1;

                CancelActiveOperation();
                CancellationTokenSource cts = new CancellationTokenSource();
                Volatile.Write(ref _operationCts, cts);
                CancellationToken ct = cts.Token;

                LastError = null;
                PortConflictDetected = false;
                _lastStderrSummary = null;

                await StopServerLockedAsync().ConfigureAwait(false);

                LaunchToolchain toolchain = await RunPreflightAsync(ct).ConfigureAwait(false);
                if (toolchain == null) return false;
                if (!await EnsureBuiltAndLinkedAsync(toolchain, rebuild, ct).ConfigureAwait(false)) return false;
                if (ct.IsCancellationRequested) return false;

                Process proc = SpawnServer(toolchain);
                if (!await AwaitServerReadyAsync(proc, ct).ConfigureAwait(false))
                {
                    await StopServerLockedAsync().ConfigureAwait(false);
                    return false;
                }

                if (!isCrashRecovery) _recentCrashes.Clear();

                SetPhase(ServicePhase.Running, string.Format("執行中 · http://127.0.0.1:{0}", Port));
                AppendLog("LAUNCHER", "KumaNode 服務已就緒：" + BaseUrl);
                Action readyHandler = ServerReady;
                if (readyHandler != null) readyHandler();
                return true;
            }
            catch (OperationCanceledException)
            {
                AppendLog("LAUNCHER", "啟動作業已取消。");
                return false;
            }
            catch (Exception ex)
            {
                Fail("啟動過程發生錯誤：" + ex.Message);
                return false;
            }
            finally
            {
                _lifecycleLock.Release();
            }
        }

        private async Task<LaunchToolchain> RunPreflightAsync(CancellationToken ct)
        {
            SetPhase(ServicePhase.Checking, "正在檢查本機環境與連接埠…");
            AppendLog("LAUNCHER", "專案目錄：" + _projectRoot);

            if (!File.Exists(Path.Combine(_projectRoot, "package.json")) ||
                !File.Exists(Path.Combine(_projectRoot, "server", "index.ts")))
            {
                Fail("找不到 KumaNode 專案檔案（請將 KumaNode.exe 置於 KumaNode 專案根目錄）。");
                return null;
            }

            Dictionary<string, string> dotEnv = LauncherConfig.LoadDotEnv(_projectRoot);
            int resolvedPort;
            string portError;
            if (!LauncherConfig.TryResolvePort(dotEnv, out resolvedPort, out portError))
            {
                PortConflictDetected = true;
                Fail(portError);
                return null;
            }
            Port = resolvedPort;

            WebView2Version = LauncherConfig.DetectWebView2Version();
            WebView2Available = !string.IsNullOrEmpty(WebView2Version);
            AppendLog("LAUNCHER", WebView2Available
                ? "已偵測到 WebView2 Runtime " + WebView2Version
                : "未偵測到 WebView2 Runtime，可改用外部瀏覽器開啟。");

            string nodePath = BuildRunner.FindExecutableOnPath("node.exe");
            if (string.IsNullOrEmpty(nodePath))
            {
                Fail("找不到 Node.js（需要 Node.js 24 以上版本）。");
                return null;
            }
            string versionOut = await BuildRunner.RunQuickCommandAsync(nodePath, "-v", dotEnv, ct).ConfigureAwait(false);
            int major = BuildRunner.ParseNodeMajor(versionOut);
            AppendLog("LAUNCHER", "偵測到 Node.js " + versionOut.Trim());
            if (major < 24)
            {
                Fail("Node.js 版本過舊（需要 v24+，目前為 " + versionOut.Trim() + "）。");
                return null;
            }

            string npmPath = BuildRunner.FindExecutableOnPath("npm.cmd") ?? BuildRunner.FindExecutableOnPath("npm.exe");
            if (string.IsNullOrEmpty(npmPath))
            {
                Fail("找不到 npm 命令。");
                return null;
            }

            if (!LauncherConfig.IsPortAvailable(Port))
            {
                PortConflictDetected = true;
                Fail(string.Format("連接埠 {0} 已被其他程式佔用，請關閉該程式或點擊「修改連接埠」。", Port));
                return null;
            }

            LaunchToolchain tc = new LaunchToolchain();
            tc.DotEnv = dotEnv;
            tc.NodePath = nodePath;
            tc.NpmPath = npmPath;
            return tc;
        }

        private async Task<bool> EnsureBuiltAndLinkedAsync(LaunchToolchain toolchain, bool forceRebuild, CancellationToken ct)
        {
            bool hasModules = Directory.Exists(Path.Combine(_projectRoot, "node_modules"));
            if (!hasModules)
            {
                SetPhase(ServicePhase.Installing, "首次啟動：正在安裝專案依賴 (npm install)…");
                int installCode = await _buildRunner.RunStepAsync(toolchain.NpmPath, "install", toolchain.DotEnv, ct).ConfigureAwait(false);
                if (installCode != 0)
                {
                    Fail("安裝依賴失敗：" + (_buildRunner.LastStderrLine ?? ("退出碼 " + installCode)));
                    return false;
                }
            }

            bool hasDist = File.Exists(Path.Combine(_projectRoot, "dist", "index.html"));
            bool hasCli = File.Exists(Path.Combine(_projectRoot, "dist-cli", "kn.mjs"));
            if (forceRebuild || !hasDist || !hasCli)
            {
                SetPhase(ServicePhase.Building, "正在建置前端介面與 kn CLI…");
                int buildCode = await _buildRunner.RunStepAsync(toolchain.NpmPath, "run build", toolchain.DotEnv, ct).ConfigureAwait(false);
                if (buildCode != 0)
                {
                    Fail("建置失敗：" + (_buildRunner.LastStderrLine ?? ("退出碼 " + buildCode)));
                    return false;
                }
            }

            string existingKn = BuildRunner.FindExecutableOnPath("kn.cmd") ?? BuildRunner.FindExecutableOnPath("kn.ps1");
            if (string.IsNullOrEmpty(existingKn))
            {
                AppendLog("LAUNCHER", "偵測到 PATH 尚未註冊全域 kn，正在自動執行 npm link…");
                int linkCode = await _buildRunner.RunStepAsync(toolchain.NpmPath, "link", toolchain.DotEnv, ct).ConfigureAwait(false);
                if (linkCode == 0)
                {
                    AppendLog("LAUNCHER", "已自動安裝全域 kn 命令。");
                }
                else
                {
                    AppendLog("WARN", "自動註冊全域 kn 失敗（不影響啟動，可稍後從托盤選單重試）。");
                }
            }
            return true;
        }

        private Process SpawnServer(LaunchToolchain toolchain)
        {
            SetPhase(ServicePhase.Starting, string.Format("正在啟動 KumaNode 服務 (:{0})…", Port));
            _intentionalStop = false;

            NativeMethods.ProcessJob job = new NativeMethods.ProcessJob();
            _serverJob = job;

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = toolchain.NodePath;
            psi.Arguments = "--experimental-strip-types server/index.ts";
            psi.WorkingDirectory = _projectRoot;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            BuildRunner.ApplyEnvironment(psi, toolchain.DotEnv);
            psi.EnvironmentVariables["KUMANODE_PORT"] = Port.ToString();

            Process proc = new Process();
            proc.StartInfo = psi;
            proc.EnableRaisingEvents = true;
            proc.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
            {
                if (!string.IsNullOrEmpty(e.Data)) AppendLog("SERVER", e.Data);
            };
            proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
            {
                if (!string.IsNullOrEmpty(e.Data))
                {
                    _lastStderrSummary = e.Data;
                    AppendLog("SERVER-ERR", e.Data);
                }
            };
            proc.Exited += OnServerExited;

            proc.Start();
            job.AddProcess(proc);
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();
            _serverProcess = proc;
            return proc;
        }

        private async Task<bool> AwaitServerReadyAsync(Process proc, CancellationToken ct)
        {
            string healthUrl = string.Format("http://127.0.0.1:{0}/api/health", Port);
            DateTime deadline = DateTime.UtcNow.AddSeconds(25);
            while (DateTime.UtcNow < deadline)
            {
                ct.ThrowIfCancellationRequested();
                if (proc.HasExited)
                {
                    Fail("伺服器啟動途中意外結束（退出碼 " + proc.ExitCode + "）：" + (_lastStderrSummary ?? "請檢視日誌"));
                    return false;
                }
                try
                {
                    using (HttpResponseMessage res = await _httpClient.GetAsync(healthUrl, ct).ConfigureAwait(false))
                    {
                        if (res.IsSuccessStatusCode)
                        {
                            string body = await res.Content.ReadAsStringAsync().ConfigureAwait(false);
                            int? healthPid = TryReadHealthPid(body);
                            if (healthPid.HasValue && healthPid.Value != proc.Id)
                            {
                                PortConflictDetected = true;
                                Fail(string.Format("連接埠 {0} 已被其他 KumaNode 進程（PID {1}）佔用，請關閉該進程或點擊「修改連接埠」。", Port, healthPid.Value));
                                return false;
                            }
                            if (!proc.HasExited) return true;
                        }
                    }
                }
                catch
                {
                    // Server still starting
                }
                await Task.Delay(250, ct).ConfigureAwait(false);
            }
            Fail("等待 KumaNode 服務就緒逾時（25 秒）。");
            return false;
        }

        private static int? TryReadHealthPid(string body)
        {
            if (string.IsNullOrWhiteSpace(body)) return null;
            try
            {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                Dictionary<string, object> dict = serializer.Deserialize<Dictionary<string, object>>(body);
                object pidObj;
                if (dict != null && dict.TryGetValue("pid", out pidObj) && pidObj != null)
                {
                    return Convert.ToInt32(pidObj);
                }
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("ProcessSupervisor.TryReadHealthPid", ex);
            }
            return null;
        }

        private void OnServerExited(object sender, EventArgs e)
        {
            if (_disposed || _intentionalStop) return;
            Process exited = sender as Process;
            int code = -1;
            try { if (exited != null) code = exited.ExitCode; } catch { code = -1; }
            AppendLog("WARN", "KumaNode 後端進程非預期退出（退出碼 " + code + "）");

            if (!string.IsNullOrEmpty(_lastStderrSummary) &&
                _lastStderrSummary.IndexOf("EADDRINUSE", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                PortConflictDetected = true;
                Fail(string.Format("連接埠 {0} 已被其他程式佔用，請關閉該程式或點擊「修改連接埠」。", Port));
                return;
            }

            DateTime now = DateTime.UtcNow;
            _recentCrashes.RemoveAll(delegate(DateTime t) { return (now - t).TotalMinutes > 2.0; });
            if (_recentCrashes.Count >= BackoffSeconds.Length)
            {
                Fail("KumaNode 短時間內連續當機多次，已停止自動重啟，請檢視日誌。");
                NotifyBalloon("KumaNode 服務異常中止", "請打開日誌視窗檢查錯誤並手動重試。", true);
                return;
            }
            int waitSec = BackoffSeconds[_recentCrashes.Count];
            _recentCrashes.Add(now);
            SetPhase(ServicePhase.Starting, string.Format("服務異常中斷，{0} 秒後自動重啟…", waitSec));
            NotifyBalloon("KumaNode 正在自動重啟", string.Format("後端進程異常退出，將於 {0} 秒後恢復。", waitSec), true);

            Task.Run(async delegate
            {
                await Task.Delay(waitSec * 1000).ConfigureAwait(false);
                if (!_disposed && !_intentionalStop)
                {
                    await StartOrRestartInternalAsync(false, true).ConfigureAwait(false);
                }
            });
        }

        public async Task StopAsync()
        {
            // Supersede any pending start and abort the one in flight so exiting never waits for a build.
            Interlocked.Increment(ref _requestGeneration);
            RequestCancelActiveOperation();
            await _lifecycleLock.WaitAsync().ConfigureAwait(false);
            try
            {
                CancelActiveOperation();
                await StopServerLockedAsync().ConfigureAwait(false);
            }
            finally
            {
                _lifecycleLock.Release();
            }
        }

        private async Task StopServerLockedAsync()
        {
            _intentionalStop = true;
            _buildRunner.TerminateActive();
            Process proc = _serverProcess;
            NativeMethods.ProcessJob job = _serverJob;
            _serverProcess = null;
            _serverJob = null;

            if (proc != null)
            {
                try
                {
                    if (!proc.HasExited)
                    {
                        if (job != null) job.TerminateAll();
                        else proc.Kill();
                        await BuildRunner.WaitProcessExitAsync(proc, 3000).ConfigureAwait(false);
                    }
                }
                catch (Exception ex)
                {
                    LauncherLog.Debug("ProcessSupervisor.StopServerLockedAsync", ex);
                }
                finally
                {
                    BuildRunner.DisposeQuietly(proc, "ProcessSupervisor.DisposeProc");
                }
            }
            if (job != null) BuildRunner.DisposeQuietly(job, "ProcessSupervisor.DisposeJob");
        }

        // Called outside the lifecycle lock: only signals cancellation, never disposes the source,
        // because the operation that owns it may still register on its token.
        private bool RequestCancelActiveOperation()
        {
            CancellationTokenSource active = Volatile.Read(ref _operationCts);
            if (active == null || active.IsCancellationRequested) return false;
            bool inFlight = Phase != ServicePhase.Running && Phase != ServicePhase.Error && Phase != ServicePhase.Idle;
            try { active.Cancel(); }
            catch (ObjectDisposedException) { return false; }
            catch (AggregateException ex) { LauncherLog.Debug("ProcessSupervisor.RequestCancel", ex); }
            return inFlight;
        }

        // Called while holding the lifecycle lock.
        private void CancelActiveOperation()
        {
            CancellationTokenSource prev = Interlocked.Exchange(ref _operationCts, null);
            if (prev != null)
            {
                try { prev.Cancel(); } catch (Exception ex) { LauncherLog.Debug("ProcessSupervisor.Cancel", ex); }
                BuildRunner.DisposeQuietly(prev, "ProcessSupervisor.DisposeCts");
            }
        }

        private void Fail(string message)
        {
            LastError = message;
            AppendLog("ERROR", message);
            SetPhase(ServicePhase.Error, message);
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            _intentionalStop = true;
            CancelActiveOperation();
            _buildRunner.TerminateActive();
            if (_serverJob != null)
            {
                BuildRunner.TerminateQuietly(_serverJob, "ProcessSupervisor.Dispose");
                BuildRunner.DisposeQuietly(_serverJob, "ProcessSupervisor.DisposeJob");
                _serverJob = null;
            }
            BuildRunner.DisposeQuietly(_serverProcess, "ProcessSupervisor.DisposeProcess");
            _serverProcess = null;
            BuildRunner.DisposeQuietly(_httpClient, "ProcessSupervisor.DisposeHttp");
            BuildRunner.DisposeQuietly(_lifecycleLock, "ProcessSupervisor.DisposeLock");
        }
    }
}
