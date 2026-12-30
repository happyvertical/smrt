import { describe, expect, it, vi } from 'vitest';
import {
  assertNotDataUri,
  assertValidDeviceFileRef,
  classifyLocationAccuracy,
  createBrowserDeviceBridge,
  createBrowserFileStore,
  createCapacitorDeviceBridge,
  createDeviceBridge,
  createMemoryFileStore,
  type DeviceFileRef,
  type SmrtDevicePlugin,
  sanitizeFileName,
  sanitizeRelativePath,
} from '../device.js';

describe('unified device bridge (#6569, slice U5)', () => {
  it('rejects data URLs, path traversal, and invalid SHA-256 digests on file references', () => {
    expect(() => assertNotDataUri('data:image/jpeg;base64,abc')).toThrow(
      TypeError,
    );
    expect(() => assertNotDataUri('DATA:text/plain,hi')).toThrow(TypeError);
    expect(sanitizeFileName('DCIM/100MEDIA/clip.mp4')).toBe('clip.mp4');
    expect(() => sanitizeFileName('..')).toThrow(TypeError);
    expect(sanitizeRelativePath('/SDCARD/DCIM/clip.mp4')).toBe(
      'SDCARD/DCIM/clip.mp4',
    );
    expect(() => sanitizeRelativePath('SDCARD/../evil.mp4')).toThrow(TypeError);

    expect(() =>
      assertValidDeviceFileRef({
        id: 'ok-id',
        uri: 'data:image/jpeg;base64,123',
        name: 'photo.jpg',
        mimeType: 'image/jpeg',
        size: 10,
        createdAt: new Date().toISOString(),
        source: 'camera-photo',
      }),
    ).toThrow(/data URL/iu);

    expect(() =>
      assertValidDeviceFileRef({
        id: '../escape',
        uri: 'file:///app/media/x.jpg',
        name: 'x.jpg',
        mimeType: 'image/jpeg',
        size: 10,
        createdAt: new Date().toISOString(),
        source: 'camera-photo',
      }),
    ).toThrow(/invalid id/iu);

    expect(() =>
      assertValidDeviceFileRef({
        id: 'id-1',
        uri: 'file:///app/media/x.jpg',
        name: 'x.jpg',
        mimeType: 'image/jpeg',
        size: 10,
        sha256: 'not-hex',
        createdAt: new Date().toISOString(),
        source: 'camera-photo',
      }),
    ).toThrow(/sha256/iu);
  });

  it('supports photo, video-by-path, folder import, readback, location, and share in browser fallback', async () => {
    const fileStore = createMemoryFileStore();
    const photoFile = new File([new Uint8Array([1, 2, 3])], 'field.jpg', {
      type: 'image/jpeg',
    });
    const videoFile = new File([new Uint8Array([4, 5, 6, 7])], 'clip.mp4', {
      type: 'video/mp4',
    });
    const docFile = new File(['notes'], 'readme.txt', { type: 'text/plain' });
    Object.defineProperty(photoFile, 'webkitRelativePath', {
      value: 'CARD/DCIM/field.jpg',
    });
    Object.defineProperty(docFile, 'webkitRelativePath', {
      value: 'CARD/notes/readme.txt',
    });

    const pickInput = vi.fn(
      async (req: {
        accept: string;
        capture?: string;
        directory?: boolean;
      }) => {
        if (req.directory) return [photoFile, docFile];
        if (req.capture && req.accept === 'image/*') return [photoFile];
        if (req.capture && req.accept === 'video/*') return [videoFile];
        return [photoFile, docFile];
      },
    );
    const shareFn = vi.fn(async () => {});

    const bridge = createBrowserDeviceBridge({
      fileStore,
      pickInput: pickInput as Parameters<
        typeof createBrowserDeviceBridge
      >[0]['pickInput'],
      geolocation: {
        getCurrentPosition(success) {
          success({
            coords: {
              latitude: 49.2827,
              longitude: -123.1207,
              accuracy: 300,
              altitude: null,
              altitudeAccuracy: null,
              heading: null,
              speed: null,
              toJSON: () => ({}),
            },
            timestamp: Date.parse('2026-12-29T12:00:00Z'),
            toJSON: () => ({}),
          });
        },
      },
      shareFn,
    });

    const photo = await bridge.capturePhoto();
    expect(photo.source).toBe('camera-photo');
    expect(photo.uri.startsWith('data:')).toBe(false);
    expect(photo.sha256).toMatch(/^[0-9a-f]{64}$/u);
    const readBack = await bridge.readFile(photo);
    expect(new Uint8Array(await readBack.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );

    const video = await bridge.captureVideo();
    expect(video.source).toBe('camera-video');
    expect(video.uri.startsWith('data:')).toBe(false);
    expect(video.size).toBe(4);

    const loc = await bridge.getLocation();
    expect(loc).toMatchObject({
      status: 'ok',
      permission: 'approximate',
      latitude: 49.2827,
      longitude: -123.1207,
      accuracyMeters: 300,
    });
    expect(classifyLocationAccuracy(12)).toBe('granted');
    expect(classifyLocationAccuracy(500)).toBe('approximate');

    const picked = await bridge.pickFiles({ accept: ['image/*'] });
    expect(picked).toHaveLength(1);
    expect(picked[0].name).toBe('field.jpg');

    const folder = await bridge.pickFolder({ accept: ['image/*'] });
    expect(folder.folderName).toBe('CARD');
    expect(folder.files).toHaveLength(1);
    expect(folder.files[0].relativePath).toBe('CARD/DCIM/field.jpg');
    expect(folder.skippedCount).toBe(1);

    expect(await bridge.share({ title: 'Report', file: photo })).toEqual({
      shared: true,
    });
    expect(shareFn).toHaveBeenCalledTimes(1);

    await bridge.deleteFile(photo);
    await expect(bridge.readFile(photo)).rejects.toThrow(/not found/iu);
  });

  it('surfaces denied location state cleanly', async () => {
    const bridge = createBrowserDeviceBridge({
      fileStore: createMemoryFileStore(),
      geolocation: {
        getCurrentPosition(_success, error) {
          error?.({
            code: 1,
            message: 'denied',
            PERMISSION_DENIED: 1,
            POSITION_UNAVAILABLE: 2,
            TIMEOUT: 3,
          });
        },
      },
    });
    expect(await bridge.getLocation()).toEqual({
      status: 'denied',
      permission: 'denied',
    });
  });

  it('wraps native Capacitor plugin, enforces durable file paths, and reads back via convertFileSrc', async () => {
    const ref: DeviceFileRef = {
      id: 'vid-1.mp4',
      uri: 'file:///data/user/0/com.example.fieldapp/files/smrt-media/vid-1.mp4',
      name: 'vid-1.mp4',
      mimeType: 'video/mp4',
      size: 2048,
      sha256: 'a'.repeat(64),
      createdAt: '2026-12-29T12:00:00.000Z',
      source: 'camera-video',
    };
    const plugin: SmrtDevicePlugin = {
      capturePhoto: vi.fn(async () => ({
        ...ref,
        source: 'camera-photo' as const,
      })),
      captureVideo: vi.fn(async () => ref),
      getLocation: vi.fn(async () => ({
        status: 'ok' as const,
        permission: 'granted' as const,
        latitude: 49.28,
        longitude: -123.12,
        accuracyMeters: 8,
        timestamp: '2026-12-29T12:00:00.000Z',
      })),
      pickFiles: vi.fn(async () => ({ files: [ref] })),
      pickFolder: vi.fn(async () => ({
        folderName: 'SDCARD',
        files: [
          {
            ...ref,
            source: 'folder-import' as const,
            relativePath: 'DCIM/vid-1.mp4',
          },
        ],
        skippedCount: 2,
      })),
      deleteFile: vi.fn(async () => {}),
      share: vi.fn(async () => ({ shared: true })),
    };

    const fetchFn = vi.fn(
      async () => new Response(new Uint8Array([9, 8, 7]), { status: 200 }),
    );
    const bridge = createCapacitorDeviceBridge(plugin, {
      convertFileSrc: (uri) =>
        `https://localhost/_capacitor_file_${uri.replace('file://', '')}`,
      fetchFn,
    });

    const video = await bridge.captureVideo({ maxDurationSeconds: 60 });
    expect(video).toEqual(ref);
    const blob = await bridge.readFile(video);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(
      new Uint8Array([9, 8, 7]),
    );
    expect(fetchFn).toHaveBeenCalledWith(
      'https://localhost/_capacitor_file_/data/user/0/com.example.fieldapp/files/smrt-media/vid-1.mp4',
    );

    const folder = await bridge.pickFolder({ accept: ['video/*'] });
    expect(folder.folderName).toBe('SDCARD');
    expect(folder.skippedCount).toBe(2);
    expect(folder.files[0].relativePath).toBe('DCIM/vid-1.mp4');

    expect(createDeviceBridge({ plugin }).backend).toBe('native');
    expect(
      createDeviceBridge({ fileStore: createMemoryFileStore() }).backend,
    ).toBe('browser');

    const photo = await bridge.capturePhoto({ computeSha256: true });
    expect(photo.source).toBe('camera-photo');
    expect(await bridge.getLocation({ highAccuracy: true })).toMatchObject({
      status: 'ok',
      permission: 'granted',
    });
    vi.mocked(plugin.getLocation).mockResolvedValueOnce({
      status: 'denied',
      permission: 'denied',
    });
    expect(await bridge.getLocation()).toEqual({
      status: 'denied',
      permission: 'denied',
    });
    expect(await bridge.pickFiles({ accept: ['video/*'] })).toEqual([ref]);
    expect(
      await bridge.share({ title: 'Clip', text: 'See clip', file: ref }),
    ).toEqual({
      shared: true,
    });
    await bridge.deleteFile(ref);
    expect(plugin.deleteFile).toHaveBeenCalledWith({ id: ref.id });

    const failingBridge = createCapacitorDeviceBridge(plugin, {
      convertFileSrc: (uri) => uri,
      fetchFn: async () => new Response('missing', { status: 404 }),
    });
    await expect(failingBridge.readFile(ref)).rejects.toThrow(/HTTP 404/iu);
  });

  it('auto-detects Capacitor.Plugins.SmrtDevice and handles browser file store fallback', async () => {
    const store = createBrowserFileStore('smrt-test-no-idb');
    const sample = new Blob(['abc'], { type: 'text/plain' });
    await store.put('f1', sample);
    expect(await store.get('f1')).toBe(sample);
    await store.delete('f1');
    expect(await store.get('f1')).toBeNull();

    const plugin: SmrtDevicePlugin = {
      capturePhoto: vi.fn(),
      captureVideo: vi.fn(),
      getLocation: vi.fn(),
      pickFiles: vi.fn(),
      pickFolder: vi.fn(),
      deleteFile: vi.fn(),
      share: vi.fn(),
    };
    const globals = globalThis as { Capacitor?: unknown };
    const previous = globals.Capacitor;
    try {
      globals.Capacitor = {
        isNativePlatform: () => false,
        Plugins: { SmrtDevice: plugin },
      };
      expect(createDeviceBridge().backend).toBe('browser');

      globals.Capacitor = {
        isNativePlatform: () => true,
        Plugins: { SmrtDevice: plugin },
      };
      expect(createDeviceBridge().backend).toBe('native');
    } finally {
      if (previous === undefined) delete globals.Capacitor;
      else globals.Capacitor = previous;
    }

    const noShareBridge = createBrowserDeviceBridge({
      fileStore: createMemoryFileStore(),
      pickInput: async () => [],
    });
    await expect(noShareBridge.capturePhoto()).rejects.toThrow(/cancelled/iu);
    await expect(noShareBridge.captureVideo()).rejects.toThrow(/cancelled/iu);
    expect(await noShareBridge.share({ text: 'hello' })).toEqual({
      shared: false,
    });
  });
});
