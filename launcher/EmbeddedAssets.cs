using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;

namespace KumaNodeLauncher
{
    /// <summary>
    /// Gzip-embedded WebView2 assemblies and native loader, shared by the local launcher and the remote workbench.
    /// </summary>
    internal static class EmbeddedAssets
    {
        private const string ResourcePrefix = "KumaNode.Embedded.";

        public static void InstallAssemblyResolver()
        {
            AppDomain.CurrentDomain.AssemblyResolve += OnAssemblyResolve;
        }

        private static Assembly OnAssemblyResolve(object sender, ResolveEventArgs args)
        {
            try
            {
                AssemblyName requested = new AssemblyName(args.Name);
                byte[] bytes = ReadDecompressedResource(ResourcePrefix + requested.Name + ".dll.gz");
                if (bytes != null) return Assembly.Load(bytes);
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("EmbeddedAssets.OnAssemblyResolve", ex);
            }
            return null;
        }

        /// <summary>Extracts WebView2Loader.dll into <paramref name="nativeDir"/> (only when changed) and loads it.</summary>
        public static void PreloadWebView2NativeLoader(string nativeDir)
        {
            try
            {
                byte[] dllBytes = ReadDecompressedResource(ResourcePrefix + "WebView2Loader.dll.gz");
                if (dllBytes == null || dllBytes.Length == 0) return;

                Directory.CreateDirectory(nativeDir);
                string targetPath = Path.Combine(nativeDir, "WebView2Loader.dll");

                bool needWrite = !File.Exists(targetPath);
                if (!needWrite)
                {
                    try
                    {
                        byte[] existing = File.ReadAllBytes(targetPath);
                        needWrite = !BytesEqual(ComputeSha256(existing), ComputeSha256(dllBytes));
                    }
                    catch
                    {
                        needWrite = false;
                    }
                }

                if (needWrite)
                {
                    try
                    {
                        File.WriteAllBytes(targetPath, dllBytes);
                    }
                    catch
                    {
                        string hashName = BitConverter.ToString(ComputeSha256(dllBytes)).Replace("-", "").Substring(0, 12);
                        targetPath = Path.Combine(nativeDir, "WebView2Loader-" + hashName + ".dll");
                        if (!File.Exists(targetPath)) File.WriteAllBytes(targetPath, dllBytes);
                    }
                }

                NativeMethods.LoadLibrary(targetPath);
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("EmbeddedAssets.PreloadWebView2NativeLoader", ex);
            }
        }

        private static byte[] ReadDecompressedResource(string resourceName)
        {
            Assembly self = Assembly.GetExecutingAssembly();
            using (Stream stream = self.GetManifestResourceStream(resourceName))
            {
                if (stream == null) return null;
                using (GZipStream gz = new GZipStream(stream, CompressionMode.Decompress))
                using (MemoryStream ms = new MemoryStream())
                {
                    gz.CopyTo(ms);
                    return ms.ToArray();
                }
            }
        }

        public static byte[] ComputeSha256(byte[] data)
        {
            using (SHA256 sha = SHA256.Create()) return sha.ComputeHash(data);
        }

        private static bool BytesEqual(byte[] a, byte[] b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false;
            return true;
        }
    }
}
