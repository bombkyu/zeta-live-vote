// ============================================================
// 제타 화면 위에 뜨는 "시청자 투표" 패널
//
// 스트리머가 보는 이 화면이 그대로 방송에 나가요.
// 투표 상태는 background가 갖고 있고, 여기서는 받아서 그리기만 해요.
//
// 파일 순서
//   1. 상태 변수          5. 화면 ② 투표 중 / 결과
//   2. 도우미 함수        6. 숫자 갱신
//   3. 패널 만들기        7. 타이머 (카운트다운·상태 확인·데모)
//   4. 화면 ① 투표 준비   8. 결과를 입력창에 넣기
//                          9. 시작
// ============================================================

// ================= 1. 상태 변수 =================

// 스트리머가 입력한 설정 (브라우저에 저장해서 다음에도 유지)
const DEFAULT_SETUP = {
  question: '',
  options: ['', '', '', ''],
  durationSec: 30,
  demo: false, // 데모 모드: 가짜 시청자가 투표
  autoInsert: true, // 끝나면 결과를 입력창에 자동으로 넣기
};
let setup = Object.assign({}, DEFAULT_SETUP);

// background에서 받은 최신 상태
let snapshot = { vote: null, counts: [], totalVoters: 0, chatConnected: 0 };

let currentScreen = null; // 'setup'(준비) | 'running'(투표 중) | 'ended'(결과)
let insertedVoteId = null; // 이미 입력창에 넣은 투표 (두 번 넣지 않으려고)

let countdownTimer = null;
let pollingTimer = null;
let demoTimer = null;

let shadow = null; // 패널이 들어가는 Shadow DOM

// ================= 2. 도우미 함수 =================

// 패널 안에서 요소 찾기
function findInPanel(selector) {
  return shadow.querySelector(selector);
}
function findAllInPanel(selector) {
  return Array.from(shadow.querySelectorAll(selector));
}

// background에 메시지 보내고 대답 받기
async function sendToBackground(type, payload) {
  try {
    return await chrome.runtime.sendMessage({ type: type, payload: payload });
  } catch (error) {
    return null; // 서비스 워커가 잠깐 꺼져 있는 경우 등
  }
}

// 사용자가 쓴 글자를 HTML에 넣을 때 태그로 해석되지 않게 바꾼다
function escapeHtml(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// 패널 아래에 잠깐 뜨는 안내 문구
let toastTimer = null;
function showToast(text, milliseconds) {
  const toast = findInPanel('.toast');
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, milliseconds || 2500);
}

// 설정을 바꾸고 저장
function saveSetup(changes) {
  setup = Object.assign({}, setup, changes);
  chrome.storage.local.set({ setup: setup });
}

// ================= 3. 패널 만들기 =================

function createPanel() {
  const host = document.createElement('div');
  host.id = 'zlv-host';

  // Shadow DOM: 제타의 CSS와 패널의 CSS가 서로 섞이지 않게 막아준다
  shadow = host.attachShadow({ mode: 'open' });
  const cssUrl = chrome.runtime.getURL('src/content/overlay.css');

  shadow.innerHTML = `
    <link rel="stylesheet" href="${cssUrl}">
    <button class="launcher" title="시청자 투표 (Alt+V)">🗳️ 시청자 투표</button>
    <section class="panel" hidden>
      <header class="head">
        <span class="title">🗳️ 시청자 투표</span>
        <span class="chat-status"></span>
        <button class="icon close" title="닫기">✕</button>
      </header>
      <div class="body"></div>
      <div class="toast" hidden></div>
    </section>`;

  document.documentElement.appendChild(host);
}

function setPanelOpen(open) {
  findInPanel('.panel').hidden = !open;
  findInPanel('.launcher').hidden = open;
}

function connectPanelButtons() {
  findInPanel('.launcher').addEventListener('click', () => setPanelOpen(true));
  findInPanel('.close').addEventListener('click', () => setPanelOpen(false));

  // Alt+V 로 열기/닫기
  window.addEventListener('keydown', (event) => {
    if (event.altKey && event.code === 'KeyV') {
      setPanelOpen(findInPanel('.panel').hidden);
    }
  });
}

// 머리 부분을 끌어서 패널 옮기기
function enableDragging() {
  const head = findInPanel('.head');
  const panel = findInPanel('.panel');
  let dragStart = null; // 끄는 중이 아니면 null

  head.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return; // 닫기 버튼은 제외
    const box = panel.getBoundingClientRect();
    dragStart = { mouseX: event.clientX, mouseY: event.clientY, left: box.left, top: box.top };
    head.setPointerCapture(event.pointerId);
  });

  head.addEventListener('pointermove', (event) => {
    if (dragStart === null) return;
    const left = dragStart.left + (event.clientX - dragStart.mouseX);
    const top = dragStart.top + (event.clientY - dragStart.mouseY);
    panel.style.left = Math.max(0, left) + 'px';
    panel.style.top = Math.max(0, top) + 'px';
    panel.style.right = 'auto';
  });

  head.addEventListener('pointerup', () => {
    if (dragStart === null) return;
    dragStart = null;
    chrome.storage.local.set({ pos: { left: panel.style.left, top: panel.style.top } }); // 위치 기억
  });
}

// background가 상태를 보내줄 때마다 화면에 반영
function applySnapshot(newSnapshot) {
  if (!newSnapshot) return;
  snapshot = newSnapshot;

  // 지금 보여줄 화면 정하기
  let screen = 'setup';
  if (snapshot.vote && snapshot.vote.status === 'running') screen = 'running';
  if (snapshot.vote && snapshot.vote.status === 'ended') screen = 'ended';

  // 화면 종류가 바뀔 때만 통째로 다시 그린다 (매번 그리면 깜빡이고 입력 중인 칸이 날아감)
  if (screen !== currentScreen) {
    currentScreen = screen;
    if (screen === 'setup') {
      drawSetupScreen();
    } else {
      drawVoteScreen();
    }
  }

  updateNumbers(); // 막대 길이, 퍼센트 같은 숫자만 갈아끼운다
  updateTimers();

  if (screen === 'ended') {
    autoInsertIfNeeded();
  }
}

// 헤더 오른쪽의 연결 상태 표시
function updateChatStatus() {
  const status = findInPanel('.chat-status');
  if (setup.demo) {
    status.textContent = '데모 모드';
    status.className = 'chat-status demo';
  } else if (snapshot.chatConnected > 0) {
    status.textContent = '● 치지직 채팅 연결됨';
    status.className = 'chat-status on';
  } else {
    status.textContent = '○ 채팅 연결 안 됨';
    status.className = 'chat-status off';
  }
}

// ================= 4. 화면 ① 투표 준비 =================

function drawSetupScreen() {
  // 선택지 입력칸 4개
  let optionInputs = '';
  for (let i = 0; i < 4; i++) {
    const placeholder = i < 2 ? '선택지 (필수)' : '선택지 (선택)';
    optionInputs += `
      <label class="opt">
        <span class="num">${i + 1}</span>
        <input data-i="${i}" maxlength="80" placeholder="${placeholder}" value="${escapeHtml(setup.options[i])}">
      </label>`;
  }

  // 투표 시간 버튼 3개
  let timeButtons = '';
  for (const seconds of [15, 30, 60]) {
    const selected = setup.durationSec === seconds ? 'on' : '';
    timeButtons += `<button class="chip ${selected}" data-sec="${seconds}">${seconds}초</button>`;
  }

  findInPanel('.body').innerHTML = `
    <label class="field">
      <span>질문 (선택)</span>
      <input class="question" maxlength="60" placeholder="예) 주희에게 뭐라고 할까?" value="${escapeHtml(setup.question)}">
    </label>
    <div class="options">${optionInputs}</div>
    <button class="ghost import">제타 선택지 불러오기 (베타)</button>
    <div class="row">
      <span class="label">투표 시간</span>
      <div class="chips">${timeButtons}</div>
    </div>
    <label class="check"><input type="checkbox" class="auto" ${setup.autoInsert ? 'checked' : ''}> 결과를 입력창에 자동으로 넣기 <small>(전송은 직접)</small></label>
    <label class="check"><input type="checkbox" class="demo" ${setup.demo ? 'checked' : ''}> 데모 모드 <small>(가짜 시청자가 투표해요)</small></label>
    <button class="primary start">투표 시작</button>
    <p class="hint">시청자는 채팅에 <b>!1</b> ~ <b>!4</b> 를 입력해요. 한 사람당 한 표, 다시 치면 바뀌어요.</p>`;

  connectSetupEvents();
}

function connectSetupEvents() {
  findInPanel('.question').addEventListener('input', (event) => {
    saveSetup({ question: event.target.value });
  });

  for (const input of findAllInPanel('.opt input')) {
    input.addEventListener('input', (event) => {
      const options = setup.options.slice(); // 복사본
      options[Number(event.target.dataset.i)] = event.target.value;
      saveSetup({ options: options });
    });
  }

  for (const button of findAllInPanel('.chip')) {
    button.addEventListener('click', () => {
      saveSetup({ durationSec: Number(button.dataset.sec) });
      for (const other of findAllInPanel('.chip')) {
        other.classList.toggle('on', other === button); // 누른 것만 켜기
      }
    });
  }

  findInPanel('.auto').addEventListener('change', (event) => {
    saveSetup({ autoInsert: event.target.checked });
  });

  findInPanel('.demo').addEventListener('change', (event) => {
    saveSetup({ demo: event.target.checked });
    updateChatStatus();
  });

  findInPanel('.import').addEventListener('click', importZetaChoices);
  findInPanel('.start').addEventListener('click', startVote);
}

// 제타 화면의 선택지를 읽어와서 입력칸에 채운다
async function importZetaChoices() {
  const answer = await sendToBackground('READ_CHOICES');
  if (!answer || !answer.ok || !answer.choices || answer.choices.length === 0) {
    showToast('화면에서 선택지를 찾지 못했어요. 제타 메뉴에서 "선택지"를 켜거나 직접 입력해주세요.', 4000);
    return;
  }

  const options = ['', '', '', ''];
  for (let i = 0; i < answer.choices.length; i++) {
    options[i] = answer.choices[i];
  }
  saveSetup({ options: options });
  drawSetupScreen();
  showToast('선택지 ' + answer.choices.length + '개를 불러왔어요');
}

async function startVote() {
  if (!setup.demo && snapshot.chatConnected === 0) {
    showToast('치지직 채팅창이 연결되지 않았어요. 채팅 팝업을 열거나 데모 모드를 켜주세요.', 4000);
    return;
  }

  const answer = await sendToBackground('VOTE_START', {
    question: setup.question,
    options: setup.options,
    durationSec: setup.durationSec,
  });

  if (!answer || !answer.ok) {
    showToast(answer && answer.error ? answer.error : '투표를 시작하지 못했어요');
    return;
  }
  applySnapshot(answer.state);
}

// ================= 5. 화면 ② 투표 중 / 결과 =================

function drawVoteScreen() {
  const vote = snapshot.vote;
  const isEnded = vote.status === 'ended';

  // 선택지 막대
  let bars = '';
  for (let i = 0; i < vote.options.length; i++) {
    bars += `
      <li class="bar">
        <div class="fill"></div>
        <span class="num">!${i + 1}</span>
        <span class="text">${escapeHtml(vote.options[i])}</span>
        <span class="pct"></span>
      </li>`;
  }

  // 아래쪽: 진행 중이면 안내 + 마감 버튼, 끝났으면 결과 + 버튼
  let bottom = '';
  if (isEnded) {
    bottom = `
      <div class="result"></div>
      <div class="actions">
        <button class="primary insert">입력창에 넣기</button>
        <button class="ghost reset">새 투표</button>
      </div>`;
  } else {
    bottom = `
      <ul class="feed"></ul>
      <p class="cta">채팅에 <b>!번호</b> 를 입력해서 투표하세요</p>
      <button class="ghost stop">지금 마감</button>`;
  }

  const question = vote.question ? `<h2 class="q">${escapeHtml(vote.question)}</h2>` : '';

  findInPanel('.body').innerHTML = `
    ${question}
    <div class="timer-row">
      <span class="timer">${isEnded ? '투표 마감' : ''}</span>
      <span class="total"></span>
    </div>
    <ol class="bars">${bars}</ol>
    ${bottom}`;

  // 버튼 연결
  if (isEnded) {
    findInPanel('.insert').addEventListener('click', () => insertWinner(true));
    findInPanel('.reset').addEventListener('click', async () => {
      applySnapshot(await sendToBackground('VOTE_RESET'));
    });
  } else {
    findInPanel('.stop').addEventListener('click', async () => {
      applySnapshot(await sendToBackground('VOTE_CLOSE'));
    });
  }
}

// ================= 6. 숫자 갱신 =================

function updateNumbers() {
  updateChatStatus();

  const vote = snapshot.vote;
  if (!vote) return;

  const counts = snapshot.counts;
  let total = 0;
  let maxCount = 0;
  for (const count of counts) {
    total = total + count;
    if (count > maxCount) maxCount = count;
  }

  // 막대마다 길이와 퍼센트
  const bars = findAllInPanel('.bar');
  for (let i = 0; i < bars.length; i++) {
    const count = counts[i] || 0;
    const percent = total === 0 ? 0 : Math.round((count / total) * 100);

    bars[i].querySelector('.fill').style.width = percent + '%';
    bars[i].querySelector('.pct').textContent = percent + '% · ' + count;
    bars[i].classList.toggle('lead', count > 0 && count === maxCount); // 1등 강조
    bars[i].classList.toggle('win', vote.status === 'ended' && vote.winner === i); // 최종 승자
  }

  const totalText = findInPanel('.total');
  if (totalText) totalText.textContent = snapshot.totalVoters + '명 참여';

  // 최근 투표자 (진행 중 화면)
  const feed = findInPanel('.feed');
  if (feed) {
    let items = '';
    for (const recent of vote.recent) {
      items += `<li><b>${escapeHtml(recent.voter)}</b> !${recent.index + 1}</li>`;
    }
    feed.innerHTML = items;
  }

  // 결과 (끝난 화면)
  if (findInPanel('.result')) {
    updateResult(vote);
  }
}

function updateResult(vote) {
  const result = findInPanel('.result');

  if (vote.winner !== null) {
    // 승자가 있음
    result.innerHTML = `
      <span class="label">시청자의 선택</span>
      <strong>${vote.winner + 1}. ${escapeHtml(vote.options[vote.winner])}</strong>`;
  } else if (vote.tied.length > 0) {
    // 동점 → 후보 버튼을 보여주고 스트리머가 고르게 한다
    let tieButtons = '';
    for (const index of vote.tied) {
      tieButtons += `<button class="chip" data-i="${index}">${index + 1}. ${escapeHtml(vote.options[index])}</button>`;
    }
    result.innerHTML = `
      <span class="label">동점! 스트리머가 골라주세요</span>
      <div class="tie">${tieButtons}</div>`;

    for (const button of result.querySelectorAll('.tie .chip')) {
      button.addEventListener('click', async () => {
        applySnapshot(await sendToBackground('VOTE_RESOLVE_TIE', { index: Number(button.dataset.i) }));
      });
    }
  } else {
    result.innerHTML = '<span class="label">아무도 투표하지 않았어요</span>';
  }

  findInPanel('.insert').disabled = vote.winner === null; // 승자가 없으면 버튼 끄기
}

// ================= 7. 타이머 =================
// 투표 중에만 도는 타이머 세 개
//   countdownTimer : 0.2초마다 남은 시간 표시
//   pollingTimer   : 1초마다 background에 상태 확인 (마감 체크 + 서비스 워커 깨우기)
//   demoTimer      : 데모 모드일 때 가짜 표 넣기

function updateTimers() {
  const isRunning = snapshot.vote !== null && snapshot.vote.status === 'running';

  if (isRunning) {
    if (countdownTimer === null) {
      countdownTimer = setInterval(showCountdown, 200);
      pollingTimer = setInterval(async () => {
        applySnapshot(await sendToBackground('GET_STATE'));
      }, 1000);
    }
    if (setup.demo && demoTimer === null) {
      startDemo();
    }
  } else {
    clearInterval(countdownTimer);
    clearInterval(pollingTimer);
    clearTimeout(demoTimer);
    countdownTimer = null;
    pollingTimer = null;
    demoTimer = null;
  }
}

function showCountdown() {
  const timer = findInPanel('.timer');
  if (!timer || !snapshot.vote) return;

  const secondsLeft = Math.max(0, Math.ceil((snapshot.vote.endsAt - Date.now()) / 1000));
  timer.textContent = secondsLeft + '초';
  timer.classList.toggle('urgent', secondsLeft <= 5); // 5초 남으면 빨갛게
}

// 데모 모드: 진짜 채팅과 똑같이 CAST 메시지로 가짜 표를 넣는다
function startDemo() {
  const optionCount = snapshot.vote.options.length;

  // 선택지마다 인기도를 랜덤으로 정해서 매번 다른 결과가 나오게 한다
  const popularity = [];
  let popularitySum = 0;
  for (let i = 0; i < optionCount; i++) {
    const value = 0.3 + Math.random();
    popularity.push(value);
    popularitySum = popularitySum + value;
  }

  // 인기도에 비례해서 선택지 하나를 뽑는다
  function pickOption() {
    let random = Math.random() * popularitySum;
    for (let i = 0; i < optionCount; i++) {
      random = random - popularity[i];
      if (random <= 0) return i;
    }
    return optionCount - 1;
  }

  function addFakeVote() {
    const voter = '시청자' + (Math.floor(Math.random() * 300) + 1);
    sendToBackground('CAST', { voter: voter, number: pickOption() + 1, source: 'demo' });
    demoTimer = setTimeout(addFakeVote, 120 + Math.random() * 380); // 0.12~0.5초 뒤 또
  }

  addFakeVote();
}

// ================= 8. 결과를 입력창에 넣기 =================
// 입력창은 다른 주소의 iframe 안에 있어서 여기서 직접 못 만진다.
// background → iframe 안의 zeta-frame.js 순서로 부탁한다.

async function insertWinner(clickedByUser) {
  const vote = snapshot.vote;
  if (!vote || vote.winner === null) return;
  const text = vote.options[vote.winner];

  // 클립보드 복사는 버튼을 누른 순간에만 허용돼서, 클릭일 때 미리 복사해둔다 (실패 대비)
  if (clickedByUser && navigator.clipboard) {
    navigator.clipboard.writeText(text).catch(() => {});
  }

  const answer = await sendToBackground('INSERT_TEXT', { text: text });
  insertedVoteId = vote.id;

  if (answer && answer.ok) {
    showToast('입력창에 넣었어요. 확인하고 전송해주세요 ✍️');
  } else if (clickedByUser) {
    showToast('입력창을 못 찾아서 클립보드에 복사했어요. 붙여넣기 해주세요.', 4000);
  } else {
    showToast('입력창을 찾지 못했어요. "입력창에 넣기"를 눌러주세요.', 4000);
  }
}

function autoInsertIfNeeded() {
  const vote = snapshot.vote;
  if (!setup.autoInsert) return;
  if (vote.winner === null) return; // 승자가 아직 없음 (동점 등)
  if (insertedVoteId === vote.id) return; // 이미 넣음
  insertWinner(false);
}

// ================= 9. 시작 =================

async function init() {
  createPanel();
  connectPanelButtons();
  enableDragging();

  // background가 보내는 상태 받기
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'STATE') applySnapshot(message.payload);
    return false;
  });

  // 저장해둔 설정과 패널 위치 불러오기
  const saved = await chrome.storage.local.get(['setup', 'pos']);
  if (saved.setup) {
    setup = Object.assign({}, DEFAULT_SETUP, saved.setup);
  }
  if (saved.pos && saved.pos.left) {
    const panel = findInPanel('.panel');
    panel.style.left = saved.pos.left;
    panel.style.top = saved.pos.top;
    panel.style.right = 'auto';
  }

  // background에 "제타 패널 떴어요" 알리고 현재 상태 받기
  const firstSnapshot = await sendToBackground('OVERLAY_HELLO');

  if (firstSnapshot && firstSnapshot.vote) {
    // 새로고침했을 때 이미 끝난 투표 결과를 또 넣지 않도록
    if (firstSnapshot.vote.status === 'ended') {
      insertedVoteId = firstSnapshot.vote.id;
    }
    setPanelOpen(true); // 투표가 있으면 패널을 열어둔다
  }

  applySnapshot(firstSnapshot || snapshot);
}

// 최상위 페이지에서, 한 번만 실행한다
if (window.top === window && !document.getElementById('zlv-host')) {
  init();
}
