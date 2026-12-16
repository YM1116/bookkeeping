// 本機模擬伺服器：不需要 Google 帳號就能試用前端。資料只存在記憶體，關掉就消失。
// 執行：npm run mock，然後在 App 的設定畫面輸入這裡印出的網址與密鑰。
import http from 'node:http';
import { makeEnv } from './mock-env.mjs';

const env = makeEnv();
env.sandbox.setup();

const port = Number(process.env.PORT || 8787);
http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method !== 'POST') {
    res.end('mock bookkeeping API');
    return;
  }
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const out = env.sandbox.doPost({ postData: { contents: body } });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(out.text);
  });
}).listen(port, () => {
  console.log(`API 網址：http://localhost:${port}/exec`);
  for (const label of ['擁有者密鑰', '家庭編輯密鑰', '家庭唯讀密鑰']) {
    console.log(`${label}：${env.keyFor(label)}`);
  }
});
