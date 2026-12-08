// GLB → glTF в виде JSON (геометрия встроена base64), текстура остаётся отдельным PNG рядом.
// Зачем: просмотрщик Claude не отдаёт .glb, а обычный JSON отдаёт; three.js читает оба вида одинаково.
// Запуск: node tools/glb2json.mjs файл.glb [ещё.glb ...]  → рядом появляется файл.gltf.json
import fs from 'node:fs';

for (const f of process.argv.slice(2)) {
  const b = fs.readFileSync(f);
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error(f + ': не GLB');
  let off = 12, json = null, bin = null;
  while (off < b.length) {
    const len = b.readUInt32LE(off), type = b.readUInt32LE(off + 4), data = b.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  if (bin && json.buffers?.length) json.buffers[0].uri = 'data:application/octet-stream;base64,' + bin.toString('base64');
  const out = f.replace(/\.glb$/, '.gltf.json');
  fs.writeFileSync(out, JSON.stringify(json));
  console.log(out, fs.statSync(out).size);
}
