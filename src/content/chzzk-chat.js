// ============================================================
// 치지직 채팅 읽기
//
// 방송 채팅창에 새 메시지가 올라올 때마다 확인해서
// "!1", "!2" 같은 투표 명령만 골라 background로 보낸다.
// (parseVoteNumber 함수는 먼저 실행된 chat-parse.js에 있다)
//
// ⚠️ 치지직 클래스 이름에는 빌드마다 바뀌는 꼬리표가 붙는다. (예: name_text__yQG50)
//    그래서 [class*="name_text"] 처럼 "이 글자가 들어 있는 클래스"로 찾는다.
//    치지직 화면 구조가 바뀌면 아래 세 줄만 고치면 된다.
//    유튜브 같은 다른 플랫폼도 이 파일을 복사해서 이 세 줄만 바꾸면 된다.
// ============================================================

const CHAT_LINE_SELECTOR = '[class*="live_chatting_list_item"], [class*="chatting_list_item"], [class*="live_chatting_message_container"]';
const NICKNAME_SELECTOR = '[class*="live_chatting_username_nickname"], [class*="name_text"], [class*="nickname"]';
const MESSAGE_SELECTOR = '[class*="live_chatting_message_text"], [class*="message_text"]';

let isVoteRunning = false; // 지금 투표 중인지 (background가 알려줌)
let recognizedCount = 0; // 이번 투표에서 인식한 표 수 (배지 표시용)
const alreadySeen = new WeakSet(); // 이미 확인한 채팅 줄 (같은 줄을 두 번 세지 않으려고)

// ---------- 채팅 한 줄 처리 ----------
function handleChatLine(line) {
  if (alreadySeen.has(line)) return;

  const messageElement = line.querySelector(MESSAGE_SELECTOR);
  if (!messageElement) return; // 아직 내용이 안 그려졌으면 나중에 다시 본다

  // 투표 전 메시지도 '봤음' 표시는 해둔다
  // → 나중에 화면에 다시 그려져도 표로 세지 않는다
  alreadySeen.add(line);
  if (!isVoteRunning) return;

  const number = parseVoteNumber(messageElement.innerText);
  if (number === null) return; // 투표 명령이 아님

  const nicknameElement = line.querySelector(NICKNAME_SELECTOR);
  if (!nicknameElement) return; // 닉네임이 없으면 한 사람 한 표를 지킬 수 없어서 버림
  const nickname = nicknameElement.innerText.trim();
  if (nickname === '') return;

  recognizedCount = recognizedCount + 1;
  chrome.runtime
    .sendMessage({ type: 'CAST', payload: { voter: nickname, number: number, source: 'chat' } })
    .catch(() => {});
  updateBadge();
}

// 화면에 새로 붙은 요소 안에서 채팅 줄을 찾는다
function handleAddedNode(node) {
  // 글자(텍스트 노드)가 붙은 경우엔 그 부모 요소를 본다
  const element = node instanceof HTMLElement ? node : node.parentElement;
  if (!element) return;

  // 경우 1: 채팅 줄 "안쪽"에 뭔가 붙음 → 그 채팅 줄을 처리
  const parentLine = element.closest(CHAT_LINE_SELECTOR);
  if (parentLine) {
    handleChatLine(parentLine);
    return;
  }

  // 경우 2: 채팅 줄 여러 개가 한꺼번에 붙음 → 전부 처리
  const lines = element.querySelectorAll(CHAT_LINE_SELECTOR);
  for (const line of lines) {
    handleChatLine(line);
  }
}

// ---------- 새 채팅 감시 시작 ----------
// MutationObserver: "페이지에 뭔가 추가되면 알려줘"
const observer = new MutationObserver((changes) => {
  for (const change of changes) {
    for (const node of change.addedNodes) {
      handleAddedNode(node);
    }
  }
});
observer.observe(document.body, { childList: true, subtree: true });

// ---------- 채팅창 구석의 상태 배지 (스트리머 확인용) ----------
let badge = null;

function updateBadge() {
  if (window.top !== window) return; // iframe 안이면 표시하지 않음

  if (badge === null) {
    badge = document.createElement('div');
    badge.style.cssText =
      'position:fixed; right:8px; bottom:8px; z-index:2147483647; padding:6px 10px;' +
      'border-radius:999px; font:600 12px/1.2 system-ui,sans-serif; color:#fff;' +
      'pointer-events:none; box-shadow:0 2px 8px rgba(0,0,0,.3);';
    document.documentElement.appendChild(badge);
  }

  if (isVoteRunning) {
    badge.style.background = '#7c5cff';
    badge.textContent = '🗳️ 투표 집계 중 · ' + recognizedCount + '표 인식';
  } else {
    badge.style.background = 'rgba(30,30,36,.85)';
    badge.textContent = '🗳️ 제타 투표 대기 중';
  }
}

// ---------- background와 연결 ----------
// 투표가 시작/끝날 때 background가 알려준다
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'STATE') {
    const vote = message.payload.vote;
    const runningNow = vote !== null && vote.status === 'running';

    if (runningNow && !isVoteRunning) {
      recognizedCount = 0; // 새 투표가 시작됨
    }
    isVoteRunning = runningNow;
    updateBadge();
  }
  return false;
});

// 처음 열렸을 때 "채팅 탭 왔어요"라고 알린다
async function connectToBackground() {
  try {
    const snapshot = await chrome.runtime.sendMessage({ type: 'CHAT_HELLO' });
    isVoteRunning = snapshot.vote !== null && snapshot.vote.status === 'running';
  } catch (error) {
    // 익스텐션이 막 업데이트된 경우 등 → 무시
  }
  updateBadge();
}
connectToBackground();
