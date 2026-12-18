<#
.SYNOPSIS
  TalonBit (TLBT) Unified Windows Miner — CPU, Multi-GPU (1 to 16+ NVIDIA/AMD/Intel GPUs via OpenCL), or CPU + GPU Together.
.DESCRIPTION
  Zero external .exe downloads (no third-party CoinMiner binaries deleted by Windows Defender).
  Uses built-in .NET hardware-accelerated SHA-256d for CPU and Windows native OpenCL.dll for Multi-GPU.
  Connects directly to TalonBit Stratum v1 Pool (stratum+tcp://pool.talonbit.com:3333).
.EXAMPLE
  & ([ScriptBlock]::Create((irm 'https://talonbit.com/downloads/talonbit-miner.ps1'))) -Address 'YOUR_TLBT_ADDRESS' -Mode both -Gpus 'all'
#>
param(
  [string]$Address = "",
  [ValidateSet("cpu", "gpu", "both")]
  [string]$Mode = "both",
  [string]$Gpus = "all",
  [int]$Threads = 0,
  [string]$PoolHost = "pool.talonbit.com",
  [int]$PoolPort = 3333,
  [string]$Worker = ""
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Pause-BeforeExit([string]$Reason = "") {
  if ($Reason) { Write-Host "" ; Write-Host $Reason -ForegroundColor Yellow }
  Write-Host ""
  Write-Host "Press ENTER to close this window..." -ForegroundColor Cyan
  try { [void](Read-Host) } catch {}
}

try {
  Write-Host ""
  Write-Host "============================================================" -ForegroundColor Yellow
  Write-Host "   TalonBit (TLBT) Unified Miner — CPU / Multi-GPU / Both   " -ForegroundColor Yellow
  Write-Host "============================================================" -ForegroundColor Yellow
  Write-Host ("   Pool: stratum+tcp://" + $PoolHost + ":" + $PoolPort) -ForegroundColor DarkGray
  Write-Host ""

  if (-not $Address -or $Address -match "^<.*>$") {
    Write-Host "Paste your TalonBit (TLBT) wallet address (from talonbit.com -> Wallet -> Copy Address):" -ForegroundColor Cyan
    $Address = (Read-Host "TLBT Wallet Address").Trim()
  }

  if ($Address -notmatch "^[1-9A-HJ-NP-Za-km-z]{20,80}$") {
    Write-Host ("[ERROR] Invalid TLBT wallet address: " + $Address) -ForegroundColor Red
    Write-Host "Open https://talonbit.com -> Wallet -> Create Wallet -> Copy Address, then try again." -ForegroundColor Yellow
    Pause-BeforeExit
    exit 1
  }

  $logicalCores = [Environment]::ProcessorCount
  if ($Threads -le 0) { $Threads = [Math]::Max(1, $logicalCores - 1) }
  if (-not $Worker) {
    $Worker = ($env:COMPUTERNAME -replace '[^A-Za-z0-9_-]', '')
    if (-not $Worker) { $Worker = "rig1" }
  }

  Write-Host ("  Wallet  : " + $Address) -ForegroundColor Green
  Write-Host ("  Mode    : " + $Mode.ToUpper()) -ForegroundColor Green
  Write-Host ("  CPU Thr : " + $Threads + " (of " + $logicalCores + " logical cores)") -ForegroundColor Gray
  Write-Host ("  GPUs    : " + $Gpus) -ForegroundColor Gray
  Write-Host ("  Worker  : " + $Worker) -ForegroundColor Gray
  Write-Host "  Stop    : Press Ctrl+C at any time" -ForegroundColor DarkGray
  Write-Host ""
  Write-Host "[1/2] Initializing native SHA-256d engine (CPU + OpenCL Multi-GPU)..." -ForegroundColor Cyan

  $csharp = @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

public static class TalonBitMiner
{
    private const ulong CL_DEVICE_TYPE_GPU = 1UL << 2;
    private const uint CL_DEVICE_NAME = 0x102B;
    private const uint CL_DEVICE_VENDOR = 0x102C;
    private const uint CL_DEVICE_MAX_COMPUTE_UNITS = 0x1002;
    private const ulong CL_MEM_READ_ONLY = 1UL << 2;
    private const ulong CL_MEM_READ_WRITE = 1UL << 0;

    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int clGetPlatformIDs(uint num_entries, IntPtr[] platforms, out uint num_platforms);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int clGetDeviceIDs(IntPtr platform, ulong device_type, uint num_entries, IntPtr[] devices, out uint num_devices);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int clGetDeviceInfo(IntPtr device, uint param_name, UIntPtr param_value_size, byte[] param_value, out UIntPtr param_value_size_ret);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern IntPtr clCreateContext(IntPtr properties, uint num_devices, IntPtr[] devices, IntPtr pfn_notify, IntPtr user_data, out int errcode_ret);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern IntPtr clCreateCommandQueue(IntPtr context, IntPtr device, ulong properties, out int errcode_ret);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern IntPtr clCreateProgramWithSource(IntPtr context, uint count, string[] strings, UIntPtr[] lengths, out int errcode_ret);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int clBuildProgram(IntPtr program, uint num_devices, IntPtr[] device_list, string options, IntPtr pfn_notify, IntPtr user_data);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern IntPtr clCreateKernel(IntPtr program, string kernel_name, out int errcode_ret);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern IntPtr clCreateBuffer(IntPtr context, ulong flags, UIntPtr size, byte[] host_ptr, out int errcode_ret);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int clEnqueueWriteBuffer(IntPtr command_queue, IntPtr buffer, uint blocking_write, UIntPtr offset, UIntPtr cb, byte[] ptr, uint num_events_in_wait_list, IntPtr event_wait_list, IntPtr ev);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int clEnqueueReadBuffer(IntPtr command_queue, IntPtr buffer, uint blocking_read, UIntPtr offset, UIntPtr cb, byte[] ptr, uint num_events_in_wait_list, IntPtr event_wait_list, IntPtr ev);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int clSetKernelArg(IntPtr kernel, uint arg_index, UIntPtr arg_size, ref IntPtr arg_value);
    [DllImport("OpenCL.dll", EntryPoint = "clSetKernelArg", CallingConvention = CallingConvention.StdCall)]
    private static extern int clSetKernelArgUInt(IntPtr kernel, uint arg_index, UIntPtr arg_size, ref uint arg_value);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int clEnqueueNDRangeKernel(IntPtr command_queue, IntPtr kernel, uint work_dim, UIntPtr[] global_work_offset, UIntPtr[] global_work_size, UIntPtr[] local_work_size, uint num_events_in_wait_list, IntPtr event_wait_list, IntPtr ev);
    [DllImport("OpenCL.dll", CallingConvention = CallingConvention.StdCall)]
    private static extern int clFinish(IntPtr command_queue);

    private const string OpenClSha256dKernel = @"
#define ROR32(x, n) (((x) >> (n)) | ((x) << (32 - (n))))
#define CH(x, y, z) (((x) & (y)) ^ (~(x) & (z)))
#define MAJ(x, y, z) (((x) & (y)) ^ ((x) & (z)) ^ ((y) & (z)))
#define EP0(x) (ROR32(x, 2) ^ ROR32(x, 13) ^ ROR32(x, 22))
#define EP1(x) (ROR32(x, 6) ^ ROR32(x, 11) ^ ROR32(x, 25))
#define SIG0(x) (ROR32(x, 7) ^ ROR32(x, 18) ^ ((x) >> 3))
#define SIG1(x) (ROR32(x, 17) ^ ROR32(x, 19) ^ ((x) >> 10))
__constant uint K256[64] = {
  0x428a2f98u,0x71374491u,0xb5c0fbcfu,0xe9b5dba5u,0x3956c25bu,0x59f111f1u,0x923f82a4u,0xab1c5ed5u,
  0xd807aa98u,0x12835b01u,0x243185beu,0x550c7dc3u,0x72be5d74u,0x80deb1feu,0x9bdc06a7u,0xc19bf174u,
  0xe49b69c1u,0xefbe4786u,0x0fc19dc6u,0x240ca1ccu,0x2de92c6fu,0x4a7484aau,0x5cb0a9dcu,0x76f988dau,
  0x983e5152u,0xa831c66du,0xb00327c8u,0xbf597fc7u,0xc6e00bf3u,0xd5a79147u,0x06ca6351u,0x14292967u,
  0x27b70a85u,0x2e1b2138u,0x4d2c6dfcu,0x53380d13u,0x650a7354u,0x766a0abbu,0x81c2c92eu,0x92722c85u,
  0xa2bfe8a1u,0xa81a664bu,0xc24b8b70u,0xc76c51a3u,0xd192e819u,0xd6990624u,0xf40e3585u,0x106aa070u,
  0x19a4c116u,0x1e376c08u,0x2748774cu,0x34b0bcb5u,0x391c0cb3u,0x4ed8aa4au,0x5b9cca4fu,0x682e6ff3u,
  0x748f82eeu,0x78a5636fu,0x84c87814u,0x8cc70208u,0x90befffau,0xa4506cebu,0xbef9a3f7u,0xc67178f2u
};
inline void sha256_transform(uint state[8], uint w[16]) {
  uint a = state[0], b = state[1], c = state[2], d = state[3];
  uint e = state[4], f = state[5], g = state[6], h = state[7];
  uint m[64];
  for (int i = 0; i < 16; i++) m[i] = w[i];
  for (int i = 16; i < 64; i++) m[i] = SIG1(m[i-2]) + m[i-7] + SIG0(m[i-15]) + m[i-16];
  for (int i = 0; i < 64; i++) {
    uint t1 = h + EP1(e) + CH(e, f, g) + K256[i] + m[i];
    uint t2 = EP0(a) + MAJ(a, b, c);
    h = g; g = f; f = e; e = d + t1;
    d = c; c = b; b = a; a = t1 + t2;
  }
  state[0] += a; state[1] += b; state[2] += c; state[3] += d;
  state[4] += e; state[5] += f; state[6] += g; state[7] += h;
}
inline uint bswap32(uint v) {
  return ((v & 0x000000FFu) << 24) | ((v & 0x0000FF00u) << 8) | ((v & 0x00FF0000u) >> 8) | ((v & 0xFF000000u) >> 24);
}
__kernel void mine_sha256d(__global const uint* headerWordsBE, __global const uint* targetBE, const uint startNonce, __global uint* foundOut) {
  uint gid = (uint)get_global_id(0);
  uint nonce = startNonce + gid;
  uint st1[8] = {0x6a09e667u,0xbb67ae85u,0x3c6ef372u,0xa54ff53au,0x510e527fu,0x9b05688cu,0x1f83d9abu,0x5be0cd19u};
  uint w1[16]; for (int i = 0; i < 16; i++) w1[i] = headerWordsBE[i];
  sha256_transform(st1, w1);
  uint w2[16]; w2[0] = headerWordsBE[16]; w2[1] = headerWordsBE[17]; w2[2] = headerWordsBE[18];
  w2[3] = bswap32(nonce); w2[4] = 0x80000000u; for (int i = 5; i < 15; i++) w2[i] = 0u; w2[15] = 640u;
  sha256_transform(st1, w2);
  uint st2[8] = {0x6a09e667u,0xbb67ae85u,0x3c6ef372u,0xa54ff53au,0x510e527fu,0x9b05688cu,0x1f83d9abu,0x5be0cd19u};
  uint w3[16]; for (int i = 0; i < 8; i++) w3[i] = st1[i];
  w3[8] = 0x80000000u; for (int i = 9; i < 15; i++) w3[i] = 0u; w3[15] = 256u;
  sha256_transform(st2, w3);
  int ok = 1;
  for (int i = 0; i < 8; i++) {
    uint hWord = bswap32(st2[7 - i]);
    uint tWord = targetBE[i];
    if (hWord < tWord) { ok = 1; break; }
    if (hWord > tWord) { ok = 0; break; }
  }
  if (ok) { if (atomic_cmpxchg(&foundOut[0], 0u, 1u) == 0u) { foundOut[1] = nonce; } }
}
";

    public class GpuInfo { public int Index; public IntPtr DeviceId; public string Name; public string Vendor; public uint ComputeUnits; }
    public static List<GpuInfo> DiscoverGpus()
    {
        var list = new List<GpuInfo>();
        try {
            uint numPlatforms = 0;
            if (clGetPlatformIDs(0, null, out numPlatforms) != 0 || numPlatforms == 0) return list;
            var platforms = new IntPtr[numPlatforms];
            if (clGetPlatformIDs(numPlatforms, platforms, out numPlatforms) != 0) return list;
            int idx = 0;
            for (int p = 0; p < numPlatforms; p++) {
                uint numDevs = 0;
                if (clGetDeviceIDs(platforms[p], CL_DEVICE_TYPE_GPU, 0, null, out numDevs) != 0 || numDevs == 0) continue;
                var devs = new IntPtr[numDevs];
                if (clGetDeviceIDs(platforms[p], CL_DEVICE_TYPE_GPU, numDevs, devs, out numDevs) != 0) continue;
                for (int d = 0; d < numDevs; d++)
                    list.Add(new GpuInfo { Index = idx++, DeviceId = devs[d], Name = GetDeviceString(devs[d], CL_DEVICE_NAME), Vendor = GetDeviceString(devs[d], CL_DEVICE_VENDOR), ComputeUnits = GetDeviceUInt(devs[d], CL_DEVICE_MAX_COMPUTE_UNITS) });
            }
        } catch { }
        return list;
    }
    private static string GetDeviceString(IntPtr dev, uint param) {
        UIntPtr sz; clGetDeviceInfo(dev, param, UIntPtr.Zero, null, out sz);
        int len = (int)sz.ToUInt64(); if (len <= 0) return "Unknown GPU";
        var buf = new byte[len]; clGetDeviceInfo(dev, param, sz, buf, out sz);
        return Encoding.UTF8.GetString(buf).TrimEnd((char)0).Trim();
    }
    private static uint GetDeviceUInt(IntPtr dev, uint param) {
        var buf = new byte[4]; UIntPtr sz;
        if (clGetDeviceInfo(dev, param, (UIntPtr)4, buf, out sz) != 0) return 1;
        return BitConverter.ToUInt32(buf, 0);
    }

    private class Job { public int Generation; public string JobId; public byte[] PrevHashHeaderBytes; public byte[] Coinb1; public byte[] Coinb2; public List<byte[]> MerkleBranch; public uint Version; public uint Bits; public uint Ntime; public string NtimeHex; public byte[] TargetBE; }
    private static volatile bool _stop = false;
    private static readonly object _jobLock = new object();
    private static readonly object _sendLock = new object();
    private static Job _currentJob = null;
    private static int _generation = 0;
    private static string _extranonce1 = "";
    private static double _difficulty = 1e-4;
    private static StreamWriter _writer = null;
    private static int _nextId = 10;
    private static string _workerAuth = "";
    private static long _cpuHashes = 0;
    private static long _gpuHashes = 0;
    private static long _accepted = 0;
    private static long _rejected = 0;
    private static int _extraSeq = 1;
    private static readonly Dictionary<int, string> _pending = new Dictionary<int, string>();
    private static long _lastSubmitMs = 0;
    private static int _pausedUntilTick = 0;
    private static readonly System.Diagnostics.Stopwatch _clock = System.Diagnostics.Stopwatch.StartNew();
    public const string MinerVersion = "talonbit-win/2.1-sharefix";
    private static readonly HashSet<string> _deadJobs = new HashSet<string>();
    private static long _stale = 0;
    private static long _dup = 0;
    private static readonly object _submitLock = new object();

    private static byte[] FromHex(string hex) { int len = hex.Length / 2; var b = new byte[len]; for (int i = 0; i < len; i++) b[i] = Convert.ToByte(hex.Substring(i * 2, 2), 16); return b; }
    private static byte[] Swab32(byte[] src) { var dst = new byte[src.Length]; for (int i = 0; i + 4 <= src.Length; i += 4) { dst[i] = src[i + 3]; dst[i + 1] = src[i + 2]; dst[i + 2] = src[i + 1]; dst[i + 3] = src[i]; } return dst; }
    private static byte[] Sha256d(SHA256 sha, byte[] data) { return sha.ComputeHash(sha.ComputeHash(data)); }
    private static byte[] TargetFromBits(uint bits) { var t = new byte[32]; int exp = (int)((bits >> 24) & 0xFF); uint mant = bits & 0x007FFFFF; int offset = 32 - exp; if (offset >= 0 && offset + 2 < 32) { t[offset] = (byte)((mant >> 16) & 0xFF); t[offset + 1] = (byte)((mant >> 8) & 0xFF); t[offset + 2] = (byte)(mant & 0xFF); } return t; }
    private static int CompareBE(byte[] a, byte[] b) { for (int i = 0; i < 32; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; } return 0; }
    // Share target = diff1 / difficulty, computed exactly like the pool (targetFromDifficulty):
    // diff1 = 0xFFFF << 208, d = max(1, round(diff * 1e9)), target = diff1 * 1e9 / d. Big-endian bytes.
    private static byte[] TargetFromDifficulty(double diff, uint blockBits) {
        var blockT = TargetFromBits(blockBits);
        if (diff <= 0 || double.IsNaN(diff) || double.IsInfinity(diff)) return blockT;
        uint[] n = new uint[12];
        n[6] = 0xFFFF0000u; // 0xFFFF << 208
        ulong carry = 0;
        for (int i = 0; i < 12; i++) { ulong v = (ulong)n[i] * 1000000000UL + carry; n[i] = (uint)v; carry = v >> 32; }
        double dr = Math.Round(diff * 1e9);
        ulong d = dr < 1.0 ? 1UL : (dr > 1.8e19 ? ulong.MaxValue : (ulong)dr);
        ulong rem = 0;
        for (int i = 11; i >= 0; i--) { ulong cur = (rem << 32) | n[i]; n[i] = (uint)(cur / d); rem = cur % d; }
        bool overflow = false; for (int i = 8; i < 12; i++) if (n[i] != 0) overflow = true;
        var shareT = new byte[32];
        if (overflow) { for (int i = 0; i < 32; i++) shareT[i] = 0xFF; }
        else for (int i = 0; i < 8; i++) { uint w = n[i]; int pos = 32 - (i + 1) * 4; shareT[pos] = (byte)(w >> 24); shareT[pos + 1] = (byte)(w >> 16); shareT[pos + 2] = (byte)(w >> 8); shareT[pos + 3] = (byte)w; }
        return CompareBE(shareT, blockT) > 0 ? shareT : blockT;
    }
    private static bool MeetsTarget(byte[] hashInternal, byte[] targetBE) {
        for (int i = 0; i < 32; i++) { byte h = hashInternal[31 - i]; byte t = targetBE[i]; if (h < t) return true; if (h > t) return false; }
        return true;
    }
    private static void WriteU32LE(byte[] buf, int offset, uint val) { buf[offset] = (byte)(val & 0xFF); buf[offset + 1] = (byte)((val >> 8) & 0xFF); buf[offset + 2] = (byte)((val >> 16) & 0xFF); buf[offset + 3] = (byte)((val >> 24) & 0xFF); }
    private static byte[] BuildHeader(Job job, string extranonce1, string extranonce2, SHA256 sha) {
        byte[] en1 = FromHex(extranonce1); byte[] en2 = FromHex(extranonce2);
        var coinbase = new byte[job.Coinb1.Length + en1.Length + en2.Length + job.Coinb2.Length];
        int p = 0; Buffer.BlockCopy(job.Coinb1, 0, coinbase, p, job.Coinb1.Length); p += job.Coinb1.Length;
        Buffer.BlockCopy(en1, 0, coinbase, p, en1.Length); p += en1.Length;
        Buffer.BlockCopy(en2, 0, coinbase, p, en2.Length); p += en2.Length;
        Buffer.BlockCopy(job.Coinb2, 0, coinbase, p, job.Coinb2.Length);
        byte[] root = Sha256d(sha, coinbase);
        var pair = new byte[64];
        foreach (var branch in job.MerkleBranch) { Buffer.BlockCopy(root, 0, pair, 0, 32); Buffer.BlockCopy(branch, 0, pair, 32, 32); root = Sha256d(sha, pair); }
        var hdr = new byte[80];
        WriteU32LE(hdr, 0, job.Version); Buffer.BlockCopy(job.PrevHashHeaderBytes, 0, hdr, 4, 32); Buffer.BlockCopy(root, 0, hdr, 36, 32);
        WriteU32LE(hdr, 68, job.Ntime); WriteU32LE(hdr, 72, job.Bits);
        return hdr;
    }
    private static void SendJson(string json) { lock (_sendLock) { if (_writer != null) { _writer.WriteLine(json); _writer.Flush(); } } }
    private static void SubmitShare(string jobId, string extra2, string ntimeHex, uint nonce) {
        // Never submit work for a job the pool has already replaced.
        Job cur; lock (_jobLock) { cur = _currentJob; }
        if (cur == null || cur.JobId != jobId) return;
        lock (_deadJobs) { if (_deadJobs.Contains(jobId)) return; }
        int id;
        lock (_submitLock) {
            // Throttle: at most ~20 shares/second per miner across all CPU/GPU threads (pool limit is 150/s).
            long now = _clock.ElapsedMilliseconds;
            long last = _lastSubmitMs;
            if (now - last < 50) Thread.Sleep((int)(50 - (now - last)));
            _lastSubmitMs = _clock.ElapsedMilliseconds;
            id = Interlocked.Increment(ref _nextId);
        }
        lock (_pending) { _pending[id] = jobId; }
        SendJson("{\"id\":" + id + ",\"method\":\"mining.submit\",\"params\":[\"" + _workerAuth + "\",\"" + jobId + "\",\"" + extra2 + "\",\"" + ntimeHex + "\",\"" + nonce.ToString("x8") + "\"]}");
    }
    private static void ParseStratumLine(string line) {
        if (string.IsNullOrWhiteSpace(line)) return;
        if (line.Contains("\"id\":1,") || line.Contains("\"id\": 1,")) { var m = Regex.Match(line, ",\"([0-9a-fA-F]{8})\",\\s*4\\]"); if (m.Success) _extranonce1 = m.Groups[1].Value; return; }
        if (line.Contains("\"id\":2,") || line.Contains("\"id\": 2,")) {
            if (line.Contains("\"result\":true") || line.Contains("\"result\": true")) Console.WriteLine("[POOL] Authorized worker: " + _workerAuth);
            else Console.WriteLine("[POOL] Authorization error: " + line);
            return;
        }
        var idMatch = Regex.Match(line, "\"id\"\\s*:\\s*(\\d+)");
        if (idMatch.Success) {
            int rid = int.Parse(idMatch.Groups[1].Value);
            if (rid >= 10) {
                string pjob = null; lock (_pending) { if (_pending.ContainsKey(rid)) { pjob = _pending[rid]; _pending.Remove(rid); } }
                if (line.Contains("\"result\":true") || line.Contains("\"result\": true")) { long acc = Interlocked.Increment(ref _accepted); Console.ForegroundColor = ConsoleColor.Green; Console.WriteLine("[SHARE] Accepted! (Total accepted: " + acc + ", rejected: " + Interlocked.Read(ref _rejected) + ")"); Console.ResetColor(); }
                else {
                    Job cur; lock (_jobLock) { cur = _currentJob; }
                    bool stale = line.Contains("desatualizado") || (pjob != null && cur != null && cur.JobId != pjob);
                    if (stale) {
                        if (pjob != null) lock (_deadJobs) { _deadJobs.Add(pjob); }
                        long st = Interlocked.Increment(ref _stale);
                        if (st <= 3 || st % 50 == 0) { Console.ForegroundColor = ConsoleColor.DarkGray; Console.WriteLine("[SHARE] Stale share skipped (job already replaced by the pool; waiting for new work) [" + st + "]"); Console.ResetColor(); }
                    }
                    else if (line.Contains("repetida")) { Interlocked.Increment(ref _dup); }
                    else {
                        long rej = Interlocked.Increment(ref _rejected);
                        Console.ForegroundColor = ConsoleColor.DarkYellow; Console.WriteLine("[SHARE] Share rejected (" + rej + "): " + line); Console.ResetColor();
                        if (line.Contains("abaixo da dificuldade") || line.Contains("muitas shares")) {
                            // Safety net: pause briefly so a mismatch can never flood the pool with thousands of rejects.
                            Interlocked.Exchange(ref _pausedUntilTick, Environment.TickCount + 2000);
                        }
                    }
                }
                return;
            }
        }
        if (line.Contains("\"mining.set_difficulty\"")) {
            var dm = Regex.Match(line, "\"params\"\\s*:\\s*\\[\\s*([0-9eE.+\\-]+)");
            if (dm.Success) { double d; if (double.TryParse(dm.Groups[1].Value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out d) && d > 0) { _difficulty = d; lock (_jobLock) { if (_currentJob != null) _currentJob.TargetBE = TargetFromDifficulty(d, _currentJob.Bits); } } }
            return;
        }
        if (line.Contains("\"mining.notify\"")) {
            var pm = Regex.Match(line, "\"params\"\\s*:\\s*\\[(.*)\\]"); if (!pm.Success) return;
            var strs = new List<string>();
            foreach (Match sm in Regex.Matches(pm.Groups[1].Value, "\"([^\"]*)\"")) strs.Add(sm.Groups[1].Value);
            if (strs.Count < 7) return;
            int tail = strs.Count; string ntimeHex = strs[tail - 1]; string bitsHex = strs[tail - 2]; string verHex = strs[tail - 3];
            var branches = new List<byte[]>(); for (int i = 4; i < tail - 3; i++) if (strs[i].Length == 64) branches.Add(FromHex(strs[i]));
            uint bits = Convert.ToUInt32(bitsHex, 16);
            var job = new Job { Generation = Interlocked.Increment(ref _generation), JobId = strs[0], PrevHashHeaderBytes = Swab32(FromHex(strs[1])), Coinb1 = FromHex(strs[2]), Coinb2 = FromHex(strs[3]), MerkleBranch = branches, Version = Convert.ToUInt32(verHex, 16), Bits = bits, Ntime = Convert.ToUInt32(ntimeHex, 16), NtimeHex = ntimeHex, TargetBE = TargetFromDifficulty(_difficulty, bits) };
            lock (_deadJobs) { if (_currentJob != null && _currentJob.JobId != job.JobId) _deadJobs.Add(_currentJob.JobId); if (_deadJobs.Count > 500) _deadJobs.Clear(); }
            lock (_jobLock) { _currentJob = job; }
        }
    }
    private static bool IsDeadJob(string jobId) { lock (_deadJobs) { return _deadJobs.Contains(jobId); } }
    private static void CpuWorker(int tid) {
        using (var sha = SHA256.Create()) {
            while (!_stop) {
                Job job; string en1; lock (_jobLock) { job = _currentJob; en1 = _extranonce1; }
                if (job == null || string.IsNullOrEmpty(en1) || IsDeadJob(job.JobId)) { Thread.Sleep(50); continue; }
                int gen = job.Generation; string en2 = ((uint)Interlocked.Increment(ref _extraSeq)).ToString("x8");
                byte[] hdr = BuildHeader(job, en1, en2, sha); uint nonce = (uint)(tid * 0x1000000); int localCount = 0;
                while (!_stop && _generation == gen && !IsDeadJob(job.JobId)) { if (unchecked(Environment.TickCount - _pausedUntilTick) < 0) { Thread.Sleep(100); continue; }
                    WriteU32LE(hdr, 76, nonce); byte[] h = Sha256d(sha, hdr); localCount++;
                    if (MeetsTarget(h, job.TargetBE)) { SubmitShare(job.JobId, en2, job.NtimeHex, nonce); en2 = ((uint)Interlocked.Increment(ref _extraSeq)).ToString("x8"); hdr = BuildHeader(job, en1, en2, sha); }
                    nonce++; if ((localCount & 0x3FFF) == 0) { Interlocked.Add(ref _cpuHashes, localCount); localCount = 0; }
                }
                if (localCount > 0) Interlocked.Add(ref _cpuHashes, localCount);
            }
        }
    }
    private static void GpuWorker(GpuInfo gpu) {
        int err; var devArr = new[] { gpu.DeviceId };
        IntPtr ctx = clCreateContext(IntPtr.Zero, 1, devArr, IntPtr.Zero, IntPtr.Zero, out err);
        if (err != 0 || ctx == IntPtr.Zero) { Console.WriteLine("[GPU " + gpu.Index + "] OpenCL context error (" + err + ")"); return; }
        IntPtr queue = clCreateCommandQueue(ctx, gpu.DeviceId, 0, out err);
        if (err != 0 || queue == IntPtr.Zero) { Console.WriteLine("[GPU " + gpu.Index + "] OpenCL queue error (" + err + ")"); return; }
        var src = new[] { OpenClSha256dKernel }; var lens = new[] { (UIntPtr)OpenClSha256dKernel.Length };
        IntPtr prog = clCreateProgramWithSource(ctx, 1, src, lens, out err);
        if (err != 0 || clBuildProgram(prog, 1, devArr, "", IntPtr.Zero, IntPtr.Zero) != 0) { Console.WriteLine("[GPU " + gpu.Index + "] OpenCL kernel build failed"); return; }
        IntPtr kernel = clCreateKernel(prog, "mine_sha256d", out err);
        if (err != 0) { Console.WriteLine("[GPU " + gpu.Index + "] OpenCL kernel error (" + err + ")"); return; }
        IntPtr bufHeader = clCreateBuffer(ctx, CL_MEM_READ_ONLY, (UIntPtr)80, null, out err);
        IntPtr bufTarget = clCreateBuffer(ctx, CL_MEM_READ_ONLY, (UIntPtr)32, null, out err);
        IntPtr bufFound = clCreateBuffer(ctx, CL_MEM_READ_WRITE, (UIntPtr)8, null, out err);
        uint batchSize = 1U << 19; var hdrWordsBytes = new byte[80]; var targetWordsBytes = new byte[32]; var zeroFound = new byte[8]; var foundBytes = new byte[8]; var globalSize = new[] { (UIntPtr)batchSize };
        Console.ForegroundColor = ConsoleColor.Cyan; Console.WriteLine("[GPU " + gpu.Index + "] Ready: " + gpu.Name + " (" + gpu.Vendor + ", " + gpu.ComputeUnits + " CUs)"); Console.ResetColor();
        using (var sha = SHA256.Create()) {
            while (!_stop) {
                Job job; string en1; lock (_jobLock) { job = _currentJob; en1 = _extranonce1; }
                if (job == null || string.IsNullOrEmpty(en1) || IsDeadJob(job.JobId)) { Thread.Sleep(50); continue; }
                int gen = job.Generation; string en2 = ((uint)Interlocked.Increment(ref _extraSeq)).ToString("x8"); byte[] hdr = BuildHeader(job, en1, en2, sha);
                for (int i = 0; i < 20; i++) WriteU32LE(hdrWordsBytes, i * 4, ((uint)hdr[i * 4] << 24) | ((uint)hdr[i * 4 + 1] << 16) | ((uint)hdr[i * 4 + 2] << 8) | hdr[i * 4 + 3]);
                for (int i = 0; i < 8; i++) WriteU32LE(targetWordsBytes, i * 4, ((uint)job.TargetBE[i * 4] << 24) | ((uint)job.TargetBE[i * 4 + 1] << 16) | ((uint)job.TargetBE[i * 4 + 2] << 8) | job.TargetBE[i * 4 + 3]);
                clEnqueueWriteBuffer(queue, bufHeader, 1, UIntPtr.Zero, (UIntPtr)80, hdrWordsBytes, 0, IntPtr.Zero, IntPtr.Zero);
                clEnqueueWriteBuffer(queue, bufTarget, 1, UIntPtr.Zero, (UIntPtr)32, targetWordsBytes, 0, IntPtr.Zero, IntPtr.Zero);
                uint startNonce = 0;
                while (!_stop && _generation == gen && !IsDeadJob(job.JobId)) { if (unchecked(Environment.TickCount - _pausedUntilTick) < 0) { Thread.Sleep(100); continue; }
                    clEnqueueWriteBuffer(queue, bufFound, 1, UIntPtr.Zero, (UIntPtr)8, zeroFound, 0, IntPtr.Zero, IntPtr.Zero);
                    clSetKernelArg(kernel, 0, (UIntPtr)IntPtr.Size, ref bufHeader); clSetKernelArg(kernel, 1, (UIntPtr)IntPtr.Size, ref bufTarget);
                    clSetKernelArgUInt(kernel, 2, (UIntPtr)4, ref startNonce); clSetKernelArg(kernel, 3, (UIntPtr)IntPtr.Size, ref bufFound);
                    clEnqueueNDRangeKernel(queue, kernel, 1, null, globalSize, null, 0, IntPtr.Zero, IntPtr.Zero);
                    clEnqueueReadBuffer(queue, bufFound, 1, UIntPtr.Zero, (UIntPtr)8, foundBytes, 0, IntPtr.Zero, IntPtr.Zero); clFinish(queue);
                    Interlocked.Add(ref _gpuHashes, batchSize);
                    if (BitConverter.ToUInt32(foundBytes, 0) != 0) {
                        uint winNonce = BitConverter.ToUInt32(foundBytes, 4); WriteU32LE(hdr, 76, winNonce);
                        if (MeetsTarget(Sha256d(sha, hdr), job.TargetBE)) SubmitShare(job.JobId, en2, job.NtimeHex, winNonce);
                        en2 = ((uint)Interlocked.Increment(ref _extraSeq)).ToString("x8"); hdr = BuildHeader(job, en1, en2, sha);
                        for (int i = 0; i < 20; i++) WriteU32LE(hdrWordsBytes, i * 4, ((uint)hdr[i * 4] << 24) | ((uint)hdr[i * 4 + 1] << 16) | ((uint)hdr[i * 4 + 2] << 8) | hdr[i * 4 + 3]);
                        clEnqueueWriteBuffer(queue, bufHeader, 1, UIntPtr.Zero, (UIntPtr)80, hdrWordsBytes, 0, IntPtr.Zero, IntPtr.Zero);
                    }
                    startNonce += batchSize;
                }
            }
        }
    }
    public static void Run(string host, int port, string address, string worker, string mode, int cpuThreads, string gpuSpec) {
        _stop = false; Console.CancelKeyPress += (s, e) => { e.Cancel = true; _stop = true; };
        bool useCpu = mode == "cpu" || mode == "both"; bool useGpu = mode == "gpu" || mode == "both";
        string suffix = mode == "both" ? worker + "-cpu-gpu" : (mode == "gpu" ? worker + "-gpu" : worker + "-cpu");
        _workerAuth = address + "." + suffix;
        var selectedGpus = new List<GpuInfo>();
        if (useGpu) {
            var allGpus = DiscoverGpus();
            if (allGpus.Count == 0) {
                Console.ForegroundColor = ConsoleColor.Yellow; Console.WriteLine("[GPU] No OpenCL GPU detected (install latest NVIDIA or AMD driver for GPU mining)."); Console.ResetColor();
                if (!useCpu) { Console.WriteLine("[INFO] Falling back to CPU mining so you can still mine right away..."); useCpu = true; }
            } else {
                Console.WriteLine("[GPU] Detected " + allGpus.Count + " OpenCL GPU(s):");
                foreach (var g in allGpus) Console.WriteLine("  [" + g.Index + "] " + g.Name + " (" + g.Vendor + ")");
                if (gpuSpec.Equals("all", StringComparison.OrdinalIgnoreCase)) selectedGpus.AddRange(allGpus);
                else { var wanted = new HashSet<int>(); foreach (var part in gpuSpec.Split(',')) { int id; if (int.TryParse(part.Trim(), out id)) wanted.Add(id); } foreach (var g in allGpus) if (wanted.Contains(g.Index)) selectedGpus.Add(g); }
                Console.WriteLine("[GPU] Active GPUs: " + selectedGpus.Count + " device(s)");
            }
        }
        if (useCpu) { Console.WriteLine("[CPU] Starting " + cpuThreads + " CPU worker thread(s)..."); for (int i = 0; i < cpuThreads; i++) { int tid = i; new Thread(() => CpuWorker(tid)) { IsBackground = true }.Start(); } }
        foreach (var gpu in selectedGpus) { var g = gpu; new Thread(() => GpuWorker(g)) { IsBackground = true }.Start(); }
        new Thread(() => {
            long lastCpu = 0, lastGpu = 0; var sw = System.Diagnostics.Stopwatch.StartNew();
            while (!_stop) {
                Thread.Sleep(5000); if (_stop) break;
                double secs = Math.Max(0.1, sw.Elapsed.TotalSeconds); sw.Restart();
                long c = Interlocked.Read(ref _cpuHashes); long g = Interlocked.Read(ref _gpuHashes);
                double cpuRate = (c - lastCpu) / secs; double gpuRate = (g - lastGpu) / secs; lastCpu = c; lastGpu = g;
                Console.WriteLine(string.Format("[STATS] CPU: {0} | GPU ({1}): {2} | TOTAL: {3} | Accepted: {4} | Rejected: {5} | Stale: {6}", FmtRate(cpuRate), selectedGpus.Count, FmtRate(gpuRate), FmtRate(cpuRate + gpuRate), Interlocked.Read(ref _accepted), Interlocked.Read(ref _rejected), Interlocked.Read(ref _stale)));
            }
        }) { IsBackground = true }.Start();
        while (!_stop) {
            try {
                Console.WriteLine("[POOL] Connecting to stratum+tcp://" + host + ":" + port + " ...");
                using (var tcp = new TcpClient()) {
                    tcp.Connect(host, port);
                    Console.ForegroundColor = ConsoleColor.Green; Console.WriteLine("[POOL] Connected to " + host + ":" + port + "!"); Console.ResetColor();
                    using (var stream = tcp.GetStream()) using (var reader = new StreamReader(stream, Encoding.ASCII)) using (var writer = new StreamWriter(stream, new UTF8Encoding(false)) { NewLine = "\n" }) {
                        _writer = writer;
                        SendJson("{\"id\":1,\"method\":\"mining.subscribe\",\"params\":[\"talonbit-win/2.1-sharefix\"]}");
                        SendJson("{\"id\":2,\"method\":\"mining.authorize\",\"params\":[\"" + _workerAuth + "\",\"x\"]}");
                        string line; while (!_stop && (line = reader.ReadLine()) != null) ParseStratumLine(line);
                    }
                }
            } catch (Exception ex) {
                if (!_stop) { Console.ForegroundColor = ConsoleColor.Yellow; Console.WriteLine("[POOL] Connection lost: " + ex.Message + " — reconnecting in 3s..."); Console.ResetColor(); Thread.Sleep(3000); }
            } finally { _writer = null; }
        }
        Console.WriteLine("\nMiner stopped cleanly.");
    }
    private static string FmtRate(double hps) { if (hps >= 1e9) return (hps / 1e9).ToString("F2") + " GH/s"; if (hps >= 1e6) return (hps / 1e6).ToString("F2") + " MH/s"; if (hps >= 1e3) return (hps / 1e3).ToString("F2") + " kH/s"; return hps.ToString("F0") + " H/s"; }
}
'@

  if (-not ("TalonBitMiner" -as [type])) { Add-Type -TypeDefinition $csharp -Language CSharp }
  Write-Host "[2/2] Starting TalonBit Miner..." -ForegroundColor Cyan
  [TalonBitMiner]::Run($PoolHost, $PoolPort, $Address, $Worker, $Mode, $Threads, $Gpus)
} catch {
  Write-Host ""
  Write-Host ("[ERROR] " + $_.Exception.Message) -ForegroundColor Red
  Pause-BeforeExit "If Windows Defender asks about this script, allow C:\TalonBitMiner and re-run."
  exit 1
}
Pause-BeforeExit
