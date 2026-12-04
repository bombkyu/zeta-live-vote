/**
 * E2E: 실제 Chromium에 익스텐션을 올리고, 제타/치지직 도메인을 가짜 페이지로 바꿔치기해서 흐름 전체를 확인한다.
 * 실행: node test/e2e.js  (playwright 필요)
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium } = require(process.env.PW_PATH || 'playwright');

const EXT = path.resolve(__dirname, '..');

const ZETA_TOP = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#111">
  <iframe src="https://frame.pingpong.ai/v1/index.html" style="width:480px;height:700px;border:0"></iframe>
</body></html>`;
const ZETA_FRAME = `<!doctype html><html><head><meta charset="utf-8"></head><body style="background:#222;color:#fff">
  <div id="log">채팅 내용</div>
  <textarea placeholder="내용 입력하기" style="position:absolute;bottom:10px;width:90%"></textarea>
</body></html>`;
const CHZZK = `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="list"></div>
<script>
  window.chat = (nick, text) => {
    const item = document.createElement('div');
    item.className = 'live_chatting_list_item__0SGhw';
    item.innerHTML = '<div class="live_chatting_message_container__vrI"><span class="name_text__yQG50"></span><span class="live_chatting_message_text__DyleH"></span></div>';
    item.querySelector('.name_text__yQG50').textContent = nick;
    item.querySelector('.live_chatting_message_text__DyleH').textContent = text;
    document.getElementById('list').appendChild(item);
  };
</script></body></html>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(cond, label) {
  console.log(`${cond ? '✅' : '❌'} ${label}`);
  if (!cond) process.exitCode = 1;
}

(async () => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zlv-'));
  const ctx = await chromium.launchPersistentContext(userDir, {
    headless: true,
    channel: 'chromium',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  await ctx.route('https://zeta-ai.io/**', (r) => r.fulfill({ contentType: 'text/html', body: ZETA_TOP }));
  await ctx.route('https://frame.pingpong.ai/**', (r) => r.fulfill({ contentType: 'text/html', body: ZETA_FRAME }));
  await ctx.route('https://chzzk.naver.com/**', (r) => r.fulfill({ contentType: 'text/html', body: CHZZK }));

  const zeta = await ctx.newPage();
  const errors = [];
  zeta.on('pageerror', (e) => errors.push(e.message));
  await zeta.goto('https://zeta-ai.io/ko/rooms/test');
  await sleep(800);

  const host = zeta.locator('#zlv-host');
  check((await host.count()) === 1, '제타 페이지에 오버레이가 붙음');

  // 채팅 미연결 상태에서 시작하면 막혀야 함
  await host.locator('.launcher').click();
  await host.locator('.opt input[data-i="0"]').fill('솔직하게 사과한다');
  await host.locator('.opt input[data-i="1"]').fill('모른 척 화제를 돌린다');
  await host.locator('.opt input[data-i="2"]').fill('조용히 안아준다');
  await host.locator('.question').fill('주희에게 뭐라고 할까?');
  await host.locator('.start').click();
  await sleep(300);
  check(/채팅창이 연결되지/.test(await host.locator('.toast').innerText()), '채팅 연결 전에는 시작 막힘');

  // 치지직 채팅 탭 열기 → 연결 표시
  const chzzk = await ctx.newPage();
  await chzzk.goto('https://chzzk.naver.com/live/abc/chat');
  await chzzk.evaluate(() => window.chat('먼저온사람', '!2')); // 투표 전 채팅은 세면 안 됨
  await sleep(700);
  check(/연결됨/.test(await host.locator('.chat-status').innerText()), '오버레이에 "치지직 채팅 연결됨" 표시');

  await zeta.bringToFront();
  await host.locator('.chip[data-sec="15"]').click();
  await host.locator('.start').click();
  await sleep(400);
  check((await host.locator('.bar').count()) === 3, '투표 시작 → 막대 3개');

  // 시청자 채팅
  await chzzk.evaluate(() => {
    chat('철수', '!1');
    chat('영희', '!2 그게 낫지');
    chat('민수', '!3');
    chat('지은', '3');
    chat('철수', '!3'); // 표 바꾸기
    chat('도배러', '!12'); // 무시
    chat('잡담', 'ㅋㅋㅋ 3번 ㄱ'); // 무시
    chat('범위밖', '!4'); // 선택지 3개뿐 → 무시
  });
  await sleep(900);
  const pcts = await host.locator('.bar .pct').allInnerTexts();
  check(JSON.stringify(pcts) === JSON.stringify(['0% · 0', '25% · 1', '75% · 3']), `집계 정확 ${JSON.stringify(pcts)}`);
  check(/4명 참여/.test(await host.locator('.total').innerText()), '참여자 4명');
  check(/투표 집계 중/.test(await chzzk.evaluate(() => document.documentElement.lastElementChild.textContent)), '채팅창 배지 표시');

  // 마감 → 결과 → 입력창 자동 입력
  await host.locator('.stop').click();
  await sleep(900);
  check(/3\. 조용히 안아준다/.test(await host.locator('.result').innerText()), '결과: 3번 승리');
  const frame = zeta.frames().find((f) => f.url().includes('pingpong'));
  const value = await frame.locator('textarea').inputValue();
  check(value === '조용히 안아준다', `입력창 자동 입력 ("${value}")`);

  // 새로고침해도 중복 입력 안 됨, 결과 유지
  await frame.locator('textarea').fill('');
  await zeta.reload();
  await sleep(1000);
  check(/조용히 안아준다/.test(await zeta.locator('#zlv-host .result').innerText()), '새로고침 후 결과 유지');
  const f2 = zeta.frames().find((f) => f.url().includes('pingpong'));
  check((await f2.locator('textarea').inputValue()) === '', '새로고침 후 중복 자동 입력 없음');

  // 동점 처리
  await zeta.locator('#zlv-host .reset').click();
  await sleep(300);
  await zeta.locator('#zlv-host .start').click();
  await sleep(300);
  await chzzk.evaluate(() => { chat('a', '!1'); chat('b', '!2'); });
  await sleep(700);
  await zeta.locator('#zlv-host .stop').click();
  await sleep(500);
  check(/동점/.test(await zeta.locator('#zlv-host .result').innerText()), '동점 안내');
  await zeta.locator('#zlv-host .tie .chip[data-i="1"]').click();
  await sleep(700);
  check(/2\. 모른 척/.test(await zeta.locator('#zlv-host .result').innerText()), '스트리머가 동점 해결');

  // 데모 모드 + 자동 마감
  await zeta.locator('#zlv-host .reset').click();
  await sleep(300);
  await zeta.locator('#zlv-host .demo').check();
  await chzzk.close();
  await sleep(500);
  await zeta.locator('#zlv-host .start').click();
  await sleep(3000);
  const demoTotal = await zeta.locator('#zlv-host .total').innerText();
  check(parseInt(demoTotal) > 3, `데모 모드 가짜 표 들어옴 (${demoTotal})`);
  console.log('   15초 자동 마감 대기…');
  await sleep(13500);
  check((await zeta.locator('#zlv-host .result').count()) === 1, '시간 끝나면 자동 마감');

  await zeta.screenshot({ path: path.join(__dirname, 'screenshot-result.png') });
  check(errors.length === 0, `페이지 에러 없음 ${errors.join(' | ')}`);
  await ctx.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
