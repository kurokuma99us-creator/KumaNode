using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace KumaNodeLauncher
{
    /// <summary>Snapshot of everything kn needs on this machine, checked against one server.</summary>
    internal sealed class KnStatus
    {
        public string Origin;
        public string ManifestError;
        public int MinNodeMajor = 24;

        public string NodePath;
        public string NodeVersion;
        public int NodeMajor;

        public string GitVersion;

        public string KnPath;
        public bool KnInstalled;
        public string LocalSha256;
        public bool ServerHasKn;
        public string ServerSha256;

        public bool PathConfigured;
        public string ShadowingKn;

        public string LoginUrl;
        public bool LoginMatchesServer;
        public string LoginMember;
        public string LoginError;

        public bool ServerHasRemoteClient;
        public bool RemoteClientOutdated;

        public bool NodeOk { get { return NodeMajor >= MinNodeMajor; } }
        public bool KnUpToDate
        {
            get { return KnInstalled && ServerHasKn && string.Equals(LocalSha256, ServerSha256, StringComparison.OrdinalIgnoreCase); }
        }
        public bool LoggedIn { get { return LoginMatchesServer && !string.IsNullOrEmpty(LoginMember); } }

        /// <summary>Everything an agent needs to use kn against this server is in place.</summary>
        public bool Ready { get { return NodeOk && KnUpToDate && LoggedIn; } }

        /// <summary>Short label for the toolbar button.</summary>
        public string Summary()
        {
            if (!KnInstalled) return "未安裝";
            if (!NodeOk) return "缺 Node.js";
            if (ServerHasKn && !KnUpToDate) return "可更新";
            if (!LoggedIn) return "未登入";
            return "就緒";
        }
    }

    /// <summary>Installs, updates, logs in and inspects the kn CLI for the remote workbench.</summary>
    internal static class KnCliManager
    {
        private static readonly HttpClient Http = CreateHttpClient();

        private static HttpClient CreateHttpClient()
        {
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            HttpClient client = new HttpClient();
            client.Timeout = TimeSpan.FromSeconds(30);
            return client;
        }

        public static string KnMjsPath() { return Path.Combine(RemotePaths.KnBinDir(), "kn.mjs"); }

        // ---------- Server ----------

        /// <summary>Checks that <paramref name="origin"/> is a reachable KumaNode server. Returns null on success.</summary>
        public static async Task<string> CheckServerAsync(string origin)
        {
            try
            {
                using (HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Get, origin + "/api/health"))
                using (HttpResponseMessage res = await Http.SendAsync(req).ConfigureAwait(false))
                {
                    string body = await res.Content.ReadAsStringAsync().ConfigureAwait(false);
                    Dictionary<string, object> json = TryParseObject(body);
                    if (res.IsSuccessStatusCode)
                    {
                        if (json != null && "kuma-node".Equals(GetString(json, "service"))) return null;
                        return "這個位址有回應，但不是 KumaNode 伺服器。";
                    }
                    string serverError = json != null ? GetString(json, "error") : null;
                    if ((int)res.StatusCode == 403 && serverError != null && serverError.IndexOf("Host", StringComparison.Ordinal) >= 0)
                    {
                        return "伺服器拒絕這個位址（" + new Uri(origin).Authority + " 不在允許清單）。" +
                               "請擁有者在 設定 → 其他裝置連線 的「額外允許的主機名」加入它。";
                    }
                    return "伺服器回應錯誤：" + (serverError ?? ("HTTP " + (int)res.StatusCode));
                }
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("KnCliManager.CheckServerAsync", ex);
                return "無法連線到 " + origin + "。請確認位址正確、伺服器已啟動，且擁有者已開啟「開放其他裝置連線」。";
            }
        }

        // ---------- Status ----------

        public static Task<KnStatus> CheckStatusAsync(string origin)
        {
            return Task.Run(async () =>
            {
                KnStatus s = new KnStatus();
                s.Origin = origin;

                try
                {
                    string body = await Http.GetStringAsync(origin + "/api/cli/manifest").ConfigureAwait(false);
                    Dictionary<string, object> manifest = TryParseObject(body);
                    if (manifest == null) throw new InvalidOperationException("manifest 不是 JSON");
                    object minNode;
                    if (manifest.TryGetValue("minNodeMajor", out minNode) && minNode is int) s.MinNodeMajor = (int)minNode;
                    Dictionary<string, object> kn = GetObject(manifest, "kn");
                    if (kn != null && IsTrue(kn, "available"))
                    {
                        s.ServerHasKn = true;
                        s.ServerSha256 = GetString(kn, "sha256");
                    }
                    Dictionary<string, object> remote = GetObject(manifest, "remoteClient");
                    if (remote != null && IsTrue(remote, "available"))
                    {
                        s.ServerHasRemoteClient = true;
                        string own = OwnExeSha256();
                        string latest = GetString(remote, "sha256");
                        s.RemoteClientOutdated = own != null && latest != null &&
                                                 !string.Equals(own, latest, StringComparison.OrdinalIgnoreCase);
                    }
                }
                catch (Exception ex)
                {
                    LauncherLog.Debug("KnCliManager.manifest", ex);
                    s.ManifestError = "讀不到伺服器的 kn 資訊（伺服器版本可能較舊）。";
                }

                s.NodePath = FindOnFreshPath("node.exe");
                if (s.NodePath != null)
                {
                    ProcessResult nv = RunProcess(s.NodePath, "-v", null, 15000);
                    if (nv.ExitCode == 0)
                    {
                        s.NodeVersion = nv.StdOut.Trim();
                        int major;
                        string head = s.NodeVersion.TrimStart('v').Split('.')[0];
                        if (int.TryParse(head, out major)) s.NodeMajor = major;
                    }
                }

                string git = FindOnFreshPath("git.exe");
                if (git != null)
                {
                    ProcessResult gv = RunProcess(git, "--version", null, 15000);
                    if (gv.ExitCode == 0) s.GitVersion = gv.StdOut.Trim();
                }

                s.KnPath = KnMjsPath();
                s.KnInstalled = File.Exists(s.KnPath);
                if (s.KnInstalled) s.LocalSha256 = FileSha256(s.KnPath);

                s.PathConfigured = UserPathContains(RemotePaths.KnBinDir());
                s.ShadowingKn = FindShadowingKn();

                await CheckLoginAsync(s).ConfigureAwait(false);
                return s;
            });
        }

        private static async Task CheckLoginAsync(KnStatus s)
        {
            string configPath = Path.Combine(RemotePaths.KnHomeDir(), "config.json");
            if (!File.Exists(configPath)) return;
            string token;
            try
            {
                Dictionary<string, object> cfg = TryParseObject(File.ReadAllText(configPath, Encoding.UTF8));
                if (cfg == null) return;
                s.LoginUrl = (GetString(cfg, "url") ?? "").TrimEnd('/');
                token = GetString(cfg, "token");
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("KnCliManager.readConfig", ex);
                return;
            }
            s.LoginMatchesServer = string.Equals(s.LoginUrl, s.Origin, StringComparison.OrdinalIgnoreCase);
            if (!s.LoginMatchesServer) return;
            if (string.IsNullOrEmpty(token))
            {
                s.LoginError = "設定檔裡沒有 Token。";
                return;
            }
            try
            {
                using (HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Get, s.Origin + "/api/auth/whoami"))
                {
                    req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                    using (HttpResponseMessage res = await Http.SendAsync(req).ConfigureAwait(false))
                    {
                        if ((int)res.StatusCode == 401 || (int)res.StatusCode == 403)
                        {
                            s.LoginError = "Token 無效或已被撤銷，請重新登入。";
                            return;
                        }
                        if (!res.IsSuccessStatusCode)
                        {
                            s.LoginError = "驗證失敗：HTTP " + (int)res.StatusCode;
                            return;
                        }
                        Dictionary<string, object> who = TryParseObject(await res.Content.ReadAsStringAsync().ConfigureAwait(false));
                        Dictionary<string, object> member = who != null ? GetObject(who, "member") : null;
                        s.LoginMember = member != null
                            ? (GetString(member, "name") ?? "?") + "（" + (GetString(member, "role") ?? "?") + "）"
                            : "?";
                    }
                }
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("KnCliManager.whoami", ex);
                s.LoginError = "無法驗證 Token：" + ex.Message;
            }
        }

        // ---------- Install / update ----------

        /// <summary>Downloads kn.mjs from the server, writes the kn.cmd shim and puts the folder on the user PATH.</summary>
        public static Task InstallAsync(string origin, string expectedSha256, Action<string> log)
        {
            return Task.Run(async () =>
            {
                string dir = RemotePaths.KnBinDir();
                Directory.CreateDirectory(dir);
                string target = KnMjsPath();
                string tmp = target + ".download";

                log("下載 " + origin + "/api/cli/kn.mjs …");
                byte[] bytes = await Http.GetByteArrayAsync(origin + "/api/cli/kn.mjs").ConfigureAwait(false);
                string actual = HexSha256(bytes);
                if (!string.IsNullOrEmpty(expectedSha256) && !string.Equals(actual, expectedSha256, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException("下載的 kn.mjs 校驗不符，已放棄安裝，請重試。");
                }
                File.WriteAllBytes(tmp, bytes);
                if (File.Exists(target)) File.Delete(target);
                File.Move(tmp, target);
                File.WriteAllText(Path.Combine(dir, "kn.cmd"), "@node \"%~dp0kn.mjs\" %*\r\n", Encoding.ASCII);
                log("已寫入 " + target + "（" + (bytes.Length / 1024) + " KB）");

                if (EnsureUserPath(dir)) log("已把 " + dir + " 加入使用者 PATH（新開的終端機才會生效）。");
            });
        }

        /// <summary>
        /// Appends <paramref name="dir"/> to the user PATH (keeping %VAR% references). Returns true if changed.
        /// KN_INSTALL_SKIP_PATH=1 skips it, as in the server's install.ps1.
        /// </summary>
        private static bool EnsureUserPath(string dir)
        {
            if (Environment.GetEnvironmentVariable("KN_INSTALL_SKIP_PATH") == "1") return false;
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey("Environment"))
            {
                string raw = key.GetValue("Path", "", RegistryValueOptions.DoNotExpandEnvironmentNames) as string ?? "";
                foreach (string part in raw.Split(';'))
                {
                    if (SamePath(Environment.ExpandEnvironmentVariables(part.Trim()), dir)) return false;
                }
                string next = raw.Trim().TrimEnd(';');
                next = next.Length == 0 ? dir : next + ";" + dir;
                key.SetValue("Path", next, RegistryValueKind.ExpandString);
            }
            RemoteNative.BroadcastEnvironmentChange();
            return true;
        }

        // ---------- Login ----------

        /// <summary>Runs `kn login &lt;origin&gt; --token &lt;token&gt;`; kn itself verifies the token and writes config.json.</summary>
        public static Task<ProcessResult> LoginAsync(string origin, string token)
        {
            return Task.Run(() =>
            {
                string node = FindOnFreshPath("node.exe");
                if (node == null) return ProcessResult.Fail("找不到 Node.js，請先安裝 Node.js 24 以上。");
                if (!File.Exists(KnMjsPath())) return ProcessResult.Fail("kn 尚未安裝，請先按「安裝 kn」。");
                string args = Quote(KnMjsPath()) + " login " + Quote(origin) + " --token " + Quote(token);
                return RunProcess(node, args, null, 30000);
            });
        }

        // ---------- Terminal ----------

        /// <summary>Opens PowerShell with kn on PATH (even before a re-login picks up the new user PATH).</summary>
        public static void OpenTerminal(string origin)
        {
            string dir = RemotePaths.KnBinDir();
            ProcessStartInfo psi = new ProcessStartInfo("powershell.exe");
            psi.UseShellExecute = false;
            psi.WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            string message = "kn 已就緒（伺服器：" + origin + "）。到專案資料夾後即可讓代理使用 kn；輸入 kn --help 查看指令。";
            psi.Arguments = "-NoExit -NoLogo -Command \"[Console]::OutputEncoding=[Text.Encoding]::UTF8; Write-Host '" +
                            message.Replace("'", "''").Replace("\"", "") + "'\"";
            psi.EnvironmentVariables["Path"] = dir + ";" + FreshPath();
            Process.Start(psi);
        }

        // ---------- Helpers ----------

        internal sealed class ProcessResult
        {
            public int ExitCode;
            public string StdOut = "";
            public string StdErr = "";

            public static ProcessResult Fail(string message)
            {
                ProcessResult r = new ProcessResult();
                r.ExitCode = -1;
                r.StdErr = message;
                return r;
            }

            public string Combined()
            {
                string text = (StdOut ?? "").Trim();
                string err = (StdErr ?? "").Trim();
                if (err.Length > 0) text = text.Length > 0 ? text + Environment.NewLine + err : err;
                return text;
            }
        }

        private static ProcessResult RunProcess(string file, string args, IDictionary<string, string> env, int timeoutMs)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(file, args);
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;
                psi.EnvironmentVariables["Path"] = FreshPath();
                if (env != null) foreach (KeyValuePair<string, string> kv in env) psi.EnvironmentVariables[kv.Key] = kv.Value;
                using (Process p = Process.Start(psi))
                {
                    Task<string> outTask = p.StandardOutput.ReadToEndAsync();
                    Task<string> errTask = p.StandardError.ReadToEndAsync();
                    if (!p.WaitForExit(timeoutMs))
                    {
                        try { p.Kill(); } catch (Exception ex) { LauncherLog.Debug("KnCliManager.Kill", ex); }
                        return ProcessResult.Fail(Path.GetFileName(file) + " 執行逾時。");
                    }
                    ProcessResult r = new ProcessResult();
                    r.ExitCode = p.ExitCode;
                    r.StdOut = outTask.Result;
                    r.StdErr = errTask.Result;
                    return r;
                }
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("KnCliManager.RunProcess", ex);
                return ProcessResult.Fail("無法執行 " + Path.GetFileName(file) + "：" + ex.Message);
            }
        }

        /// <summary>Machine + user PATH as stored now (this process's PATH is stale after installing Node).</summary>
        private static string FreshPath()
        {
            string machine = Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.Machine) ?? "";
            string user = Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.User) ?? "";
            string current = Environment.GetEnvironmentVariable("Path") ?? "";
            return machine + ";" + user + ";" + current;
        }

        private static string FindOnFreshPath(string fileName)
        {
            foreach (string part in FreshPath().Split(';'))
            {
                string dir = part.Trim().Trim('"');
                if (dir.Length == 0) continue;
                try
                {
                    string candidate = Path.Combine(Environment.ExpandEnvironmentVariables(dir), fileName);
                    if (File.Exists(candidate)) return candidate;
                }
                catch (ArgumentException)
                {
                    // Malformed PATH entry
                }
            }
            return null;
        }

        /// <summary>A different `kn` found earlier on PATH than ours (e.g. from `npm link`), which would win.</summary>
        private static string FindShadowingKn()
        {
            string ours = RemotePaths.KnBinDir();
            foreach (string part in FreshPath().Split(';'))
            {
                string dir = part.Trim().Trim('"');
                if (dir.Length == 0) continue;
                string expanded;
                try { expanded = Environment.ExpandEnvironmentVariables(dir); }
                catch (ArgumentException) { continue; }
                if (SamePath(expanded, ours)) return null;
                foreach (string name in new string[] { "kn.exe", "kn.cmd", "kn.bat", "kn.ps1" })
                {
                    try
                    {
                        string candidate = Path.Combine(expanded, name);
                        if (File.Exists(candidate)) return candidate;
                    }
                    catch (ArgumentException)
                    {
                        // Malformed PATH entry
                    }
                }
            }
            return null;
        }

        private static bool UserPathContains(string dir)
        {
            string user = Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.User) ?? "";
            foreach (string part in user.Split(';'))
            {
                if (SamePath(Environment.ExpandEnvironmentVariables(part.Trim()), dir)) return true;
            }
            return false;
        }

        private static bool SamePath(string a, string b)
        {
            if (string.IsNullOrEmpty(a) || string.IsNullOrEmpty(b)) return false;
            return string.Equals(a.Trim().TrimEnd('\\', '/'), b.Trim().TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase);
        }

        private static string ownExeSha256;

        private static string OwnExeSha256()
        {
            if (ownExeSha256 == null)
            {
                try { ownExeSha256 = FileSha256(Assembly.GetExecutingAssembly().Location); }
                catch (Exception ex) { LauncherLog.Debug("KnCliManager.OwnExeSha256", ex); ownExeSha256 = ""; }
            }
            return ownExeSha256.Length > 0 ? ownExeSha256 : null;
        }

        private static string FileSha256(string path)
        {
            return HexSha256(File.ReadAllBytes(path));
        }

        private static string HexSha256(byte[] data)
        {
            return BitConverter.ToString(EmbeddedAssets.ComputeSha256(data)).Replace("-", "").ToLowerInvariant();
        }

        private static string Quote(string value)
        {
            return "\"" + (value ?? "").Replace("\"", "") + "\"";
        }

        private static Dictionary<string, object> TryParseObject(string json)
        {
            try { return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json); }
            catch (Exception) { return null; }
        }

        private static Dictionary<string, object> GetObject(Dictionary<string, object> obj, string key)
        {
            object value;
            return obj.TryGetValue(key, out value) ? value as Dictionary<string, object> : null;
        }

        private static string GetString(Dictionary<string, object> obj, string key)
        {
            object value;
            return obj.TryGetValue(key, out value) ? value as string : null;
        }

        private static bool IsTrue(Dictionary<string, object> obj, string key)
        {
            object value;
            return obj.TryGetValue(key, out value) && value is bool && (bool)value;
        }
    }
}
