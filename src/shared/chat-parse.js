// ============================================================
// 채팅 한 줄에서 투표 번호를 뽑는다.
//
//   "2"          → 2     (숫자 하나만)
//   "!2"         → 2
//   "! 2"        → 2
//   "！2"        → 2     (전각 느낌표)
//   "!2 고백해"   → 2     (뒤에 이유를 붙여도 됨)
//   "!12", "2번 ㄱ", "ㅋㅋ !2", "!0"  → null (투표 아님)
// ============================================================

function isOneToNine(text) {
  return text.length === 1 && text >= '1' && text <= '9';
}

function parseVoteNumber(text) {
  if (!text) return null;
  const message = String(text).trim();

  // 1) 숫자 하나만 친 경우
  if (isOneToNine(message)) {
    return Number(message);
  }

  // 2) 느낌표로 시작하는 경우
  if (message.startsWith('!') || message.startsWith('！')) {
    const rest = message.slice(1).trim(); // "!2 고백해" → "2 고백해"
    const firstWord = rest.split(' ')[0]; // "2 고백해" → "2"
    if (isOneToNine(firstWord)) {
      return Number(firstWord);
    }
  }

  return null;
}

// Node 테스트에서 불러 쓸 수 있게 내보내기 (브라우저에서는 무시됨)
if (typeof module !== 'undefined') {
  module.exports = { parseVoteNumber };
}
