// ============================================================
// 제타 채팅 iframe 안에서 도는 스크립트
//
// 제타의 채팅 화면은 zeta-ai.io가 아니라 frame.pingpong.ai 라는
// 다른 주소의 iframe 안에 그려져요. 그래서 입력창을 만지는 일은 여기서 해요.
//
// 하는 일 두 가지:
//   1) ZETA_INSERT       : 입력창에 글자 넣기 (전송은 안 함)
//   2) ZETA_READ_CHOICES : 화면의 선택지 버튼 글자 읽기 (베타)
//
// ⚠️ 제타 화면 구조가 바뀌면 아래 값들만 고치면 돼요.
// ============================================================

// 입력창이 될 수 있는 요소들
const INPUT_SELECTORS = 'textarea, [contenteditable="true"], [contenteditable="plaintext-only"], input[type="text"]';

// placeholder에 이 단어가 있으면 채팅 입력창으로 본다 (현재 제타: "내용 입력하기")
const INPUT_HINT_WORDS = ['입력', '메시지', 'message'];

// 선택지 읽을 때 걸러낼 일반 버튼 글자들
const UI_BUTTON_WORDS = ['무료', '스냅샷', '전송', '보내기', '신고', '수정', '다시', '되돌리기', '닫기', '확인', '취소'];

// ---------- 도우미 ----------
function isVisible(element) {
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
}

// 채팅 입력창 찾기
function findChatInput() {
  const candidates = Array.from(document.querySelectorAll(INPUT_SELECTORS)).filter(isVisible);
  if (candidates.length === 0) return null;

  // 1순위: placeholder에 "입력" 같은 단어가 있는 것
  for (const element of candidates) {
    const placeholder = (element.getAttribute('placeholder') || element.getAttribute('aria-label') || '').toLowerCase();
    for (const word of INPUT_HINT_WORDS) {
      if (placeholder.includes(word)) return element;
    }
  }

  // 2순위: 화면에서 가장 아래 있는 것 (채팅 입력창은 보통 맨 아래)
  let lowest = candidates[0];
  for (const element of candidates) {
    if (element.getBoundingClientRect().top > lowest.getBoundingClientRect().top) {
      lowest = element;
    }
  }
  return lowest;
}

// ---------- 1) 입력창에 글자 넣기 ----------
// 제타는 React로 만들어져서 input.value = '...' 만 하면
// 화면에는 보여도 제타가 모르고, 전송 버튼이 안 켜져요.
// 그래서 "사람이 키보드로 친 것처럼" 넣어요.
function typeIntoInput(input, text) {
  input.focus();
  const isTextBox = input.tagName === 'TEXTAREA' || input.tagName === 'INPUT';

  // 방법 1: 기존 글자를 전체 선택하고, 그 위에 새 글자를 입력
  if (isTextBox) {
    input.select();
  } else {
    document.execCommand('selectAll', false);
  }
  document.execCommand('insertText', false, text);

  const currentText = isTextBox ? input.value : input.innerText;
  if (currentText.trim() === text.trim()) return true;

  // 방법 2 (방법 1이 안 먹혔을 때): 값을 직접 넣고 "입력됨" 이벤트를 보낸다
  if (input.tagName === 'TEXTAREA') {
    // React가 덮어쓴 setter 말고, 브라우저 원래의 value setter를 써야 React가 알아챈다
    const originalSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    originalSetter.call(input, text);
  } else if (input.tagName === 'INPUT') {
    const originalSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    originalSetter.call(input, text);
  } else {
    input.textContent = text;
  }
  input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
  return true;
}

// ---------- 2) 선택지 버튼 읽기 (베타) ----------
// 제타 "선택지" 기능을 켜면 입력창 위에 선택지 버튼이 생긴다.
// 제타 내부 구조를 몰라서 추측으로 찾는다:
//   입력창 바로 위쪽에 있고, 글자가 문장처럼 생긴 버튼
function readChoiceButtons() {
  const input = findChatInput();
  const inputTop = input ? input.getBoundingClientRect().top : window.innerHeight;
  const searchFrom = inputTop - window.innerHeight * 0.45; // 입력창 위로 화면 45%까지만 본다

  const choices = [];
  const buttons = document.querySelectorAll('button, [role="button"]');

  for (const button of buttons) {
    if (!isVisible(button)) continue;

    const top = button.getBoundingClientRect().top;
    if (top >= inputTop || top <= searchFrom) continue; // 범위 밖

    const text = button.innerText.trim().replace(/\s+/g, ' '); // 줄바꿈·여러 칸 공백 → 한 칸
    if (text.length < 4 || text.length > 120) continue; // 너무 짧거나 김
    if (UI_BUTTON_WORDS.includes(text)) continue; // "전송" 같은 일반 버튼
    if (choices.includes(text)) continue; // 중복

    choices.push(text);
    if (choices.length === 4) break;
  }
  return choices;
}

// ---------- background가 보낸 메시지 받기 ----------
// 이 메시지는 탭 안의 모든 프레임(광고 iframe 등)에 다 간다.
// 입력창이 없는 프레임은 대답하지 않고, 입력창이 있는 프레임만 대답한다.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'ZETA_INSERT') {
    const input = findChatInput();
    if (input) {
      sendResponse({ ok: typeIntoInput(input, message.text) });
    }
  }

  if (message.type === 'ZETA_READ_CHOICES') {
    if (findChatInput()) {
      sendResponse({ ok: true, choices: readChoiceButtons() });
    }
  }

  return false;
});
