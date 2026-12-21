import { deepFreeze } from '../internal/freeze.js';

export interface WindowsRuntimeMember {
  archiveIndex: number;
  name: string;
  bytes: number;
  sha256: string;
}

// PE loader files from the exact verified Windows b13016 publisher ZIPs.
// The same common bytes occur in the CUDA and Vulkan executables' archives.
const common: readonly WindowsRuntimeMember[] = [
  {
    archiveIndex: 0,
    name: 'LICENSE-LLVM-OpenMP',
    bytes: 19_741,
    sha256: 'fdad1758a9e1f9d5a81e18879b3406772115edc92c24bfa36b70c654f325e8e4',
  },
  {
    archiveIndex: 0,
    name: 'ggml-base.dll',
    bytes: 856_064,
    sha256: '865aa914198cfffed600e6273498152a450552c367cd1d75e8f8a98b68070f04',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-alderlake.dll',
    bytes: 1_511_936,
    sha256: '457165404d4ed4b1b71eff039d50b2260d1acfc29b898e4add45fdc239b24f77',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-cannonlake.dll',
    bytes: 1_747_456,
    sha256: '3bb854d897296464c8bdad2c89f85965af824703f30247b37458503a1db4aa2e',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-cascadelake.dll',
    bytes: 1_716_736,
    sha256: '46f099a7c5d65e370d3149b0a9e97a400887faaacf3fc04628113fce7ecbc1b3',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-cooperlake.dll',
    bytes: 1_725_952,
    sha256: '6f1567815fd3b340b9f1ff4f362d3fc3af959d2186a54412ec9a38904e46e91d',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-haswell.dll',
    bytes: 1_518_080,
    sha256: '395d80c545e66e49ba3a51676916909d4a083bb91ea9ae20f86d9554cb5894ed',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-icelake.dll',
    bytes: 1_724_928,
    sha256: 'fc55ca28f35327d2f2f0a5f3522e7a4e561d8cf8d31679ddeae71286e90c4048',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-ivybridge.dll',
    bytes: 1_383_936,
    sha256: '6fb076fb7ad8c9040dc3859615447761382b721922e3ba3b662c3bf4aa0827d3',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-piledriver.dll',
    bytes: 1_378_816,
    sha256: 'dee752d38b603aa906e25e9b997d0f7c71862ee47ba36bfcd8098c3899c0aa0f',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-sandybridge.dll',
    bytes: 1_355_264,
    sha256: '28baedfb6ed0a0780653a1ee121db316772f20ba559cbf703c901b66b1e21f3c',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-sapphirerapids.dll',
    bytes: 2_004_480,
    sha256: '303ce2073698f9a2665455679212de13d3a22ada44c08b6ea5da0ae46c634e59',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-skylakex.dll',
    bytes: 1_738_752,
    sha256: '3e40a598fd8afce105e38809e89eca14fc1e59bba18a77e0c071d6a52d01a506',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-sse42.dll',
    bytes: 977_408,
    sha256: 'a0404bc1e103c28d7315631425309e4229bae0e48a5cd7f545a9d38c85802d30',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-x64.dll',
    bytes: 970_240,
    sha256: '4fe46649484769843f1d740e7766d81d212c16c695398c40e24c117f3afcfa7c',
  },
  {
    archiveIndex: 0,
    name: 'ggml-cpu-zen4.dll',
    bytes: 1_734_656,
    sha256: '775bd513aad372063d5fcbba78481b8d07b8d2456d9b645bbf8ea127fe12b242',
  },
  {
    archiveIndex: 0,
    name: 'ggml-rpc.dll',
    bytes: 249_344,
    sha256: '4367b7f42efa4009f9b932948eb4778119d68588a7dcd3d695bf6e8330ac1673',
  },
  {
    archiveIndex: 0,
    name: 'ggml.dll',
    bytes: 78_848,
    sha256: '644c15f1fbad3a5991984a07f94617b1c4263d36894da7fc3fbfd8a5f63b675f',
  },
  {
    archiveIndex: 0,
    name: 'libomp.dll',
    bytes: 856_064,
    sha256: '1e4222f195d84e7355109d778e751dfe3c085e42c947f7fe3d7853181329dd40',
  },
  {
    archiveIndex: 0,
    name: 'llama-common.dll',
    bytes: 8_869_888,
    sha256: '412d2edcbe5dde351fcd2c29fc364e21f7c27afea8fedf216c0ae34ff4f5df72',
  },
  {
    archiveIndex: 0,
    name: 'llama-server-impl.dll',
    bytes: 10_171_392,
    sha256: 'fd1cc28f57d947a089f6ed73df043976902d4c6b269c3741531590d04a58e0a8',
  },
  {
    archiveIndex: 0,
    name: 'llama-server.exe',
    bytes: 10_240,
    sha256: 'e2f930d1f7a7d8207c4f8ee4185fb4b6cc3f76614d8e3a6e101d02378447c6db',
  },
  {
    archiveIndex: 0,
    name: 'llama.dll',
    bytes: 4_301_824,
    sha256: '51e588ecd85d94eec2890349cecd9f016080415fb25c7fe44cb7e7997c763ebb',
  },
  {
    archiveIndex: 0,
    name: 'mtmd.dll',
    bytes: 3_096_064,
    sha256: '43644e6d18e60db8c842185ea99c4b060d417e173206b5fc59848ce766628434',
  },
];

export const WINDOWS_LLAMA_RUNTIME_MEMBERS = deepFreeze({
  cuda: [
    ...common,
    {
      archiveIndex: 0,
      name: 'ggml-cuda.dll',
      bytes: 810_021_376,
      sha256:
        'f1c62652153cf57174ab518623d3baa0c6ea023bd565c3f836c5db2024c0e094',
    },
    {
      archiveIndex: 1,
      name: 'cublas64_12.dll',
      bytes: 100_033_536,
      sha256:
        'e40202fe4223c1cd2d2dce7beec59e1ed61c7801bd827309183be9b50e358f4c',
    },
    {
      archiveIndex: 1,
      name: 'cublasLt64_12.dll',
      bytes: 473_551_360,
      sha256:
        '2a896460bef60ed57ef32b0875812f355a6984e671d638bb632f5e8c1d7a831f',
    },
    {
      archiveIndex: 1,
      name: 'cudart64_12.dll',
      bytes: 553_984,
      sha256:
        'd28e42265da7462162a54da6b7a99ea4fa2caf8139d862bb500db875d0b32dfc',
    },
  ],
  vulkan: [
    ...common,
    {
      archiveIndex: 0,
      name: 'ggml-vulkan.dll',
      bytes: 43_324_416,
      sha256:
        'bd785972cc1fcfea6d6b387e8bf70600efe63cca542fe45cf6e6ac02137bb3d5',
    },
  ],
});
