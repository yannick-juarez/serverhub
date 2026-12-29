import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

test('edits images and saves video frames as new files next to the original', async () => {
  const { editMedia, parseEdit } = await import('../src/modules/media/media.edit');
  const dir = mkdtempSync(path.join(tmpdir(), 'serverhub-media-edit-'));
  try {
    const image = path.join(dir, 'photo.jpg');
    execFileSync('convert', ['-size', '2000x1000', 'gradient:red-blue', image]);
    const size = (file: string) => execFileSync('identify', ['-format', '%w %h', file]).toString().trim();

    const resized = await editMedia('storage', image, { op: 'resize', width: 1280 });
    assert.equal(resized.name, 'photo-1280w.jpg');
    assert.equal(size(resized.path), '1280 640');

    const again = await editMedia('storage', image, { op: 'resize', width: 1280 });
    assert.equal(again.name, 'photo-1280w (2).jpg');
    await assert.rejects(editMedia('storage', image, { op: 'resize', width: 2000 }), /already 2000px/);

    const cropped = await editMedia('storage', image, { op: 'crop', x: 0.25, y: 0, width: 0.5, height: 0.5 });
    assert.equal(size(cropped.path), '1000 500');

    const rotated = await editMedia('storage', image, { op: 'rotate', degrees: 90 });
    assert.equal(size(rotated.path), '1000 2000');

    const converted = await editMedia('storage', image, { op: 'convert', format: 'png' });
    assert.equal(converted.name, 'photo-png.png');

    const video = path.join(dir, 'clip.mp4');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10', '-t', '2', video]);
    const frame = await editMedia('storage', video, { op: 'frame', time: 1 });
    assert.ok(existsSync(frame.path));
    assert.equal(size(frame.path), '320 240');

    assert.ok(existsSync(image), 'the original is never touched');
    await assert.rejects(editMedia('storage', video, { op: 'resize', width: 100 }), /Only PNG/);
    assert.throws(() => parseEdit({ op: 'crop', x: 0.8, y: 0, width: 0.5, height: 1 }), /outside/);
    assert.throws(() => parseEdit({ op: 'rm' }), /Unknown/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
