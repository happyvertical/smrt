import { readFile, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  appDir,
  appFile,
  materializeApp,
} from '@happyvertical/smrt-planner/app';
import { appOptions } from '../../../app-options.js';

const immutableJs = /^_app\/immutable\/(?:[\w-]+\/)*[\w.-]+\.js$/;

export async function GET({ params }) {
  const isIndex = !params.path;
  if (!isIndex && !immutableJs.test(params.path)) {
    return new Response(null, { status: 404 });
  }

  const file = appFile(isIndex ? 'index.html' : params.path);
  if ((await realpath(appDir)) !== dirname(appFile('index.html'))) {
    throw new Error('appDir and appFile resolve to different app roots');
  }

  try {
    const data = await readFile(file);
    return new Response(data, {
      headers: {
        'content-type': isIndex
          ? 'text/html; charset=utf-8'
          : 'text/javascript',
        'cache-control': isIndex
          ? 'no-cache'
          : 'public, max-age=31536000, immutable',
      },
    });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return new Response(null, { status: 404 });
  }
}

export function POST({ params }) {
  if (params.path !== 'materialize') return new Response(null, { status: 404 });
  materializeApp({ ...appOptions, outDir: resolve('bundled-site') });
  return new Response(null, { status: 204 });
}
