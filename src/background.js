// ============================================================
// Background (서비스 워커) = 익스텐션의 중앙 관리자
//
// - 투표 상태는 여기 한 곳에만 있어요. 다른 탭들은 받아서 보여주기만 해요.
// - 치지직 탭(표가 들어오는 곳)과 제타 탭(결과를 보여주는 곳)을 이어줘요.
// - 크롬은 서비스 워커를 언제든 껐다 켤 수 있어서, 상태를 storage에 같이 저장해요.
// ============================================================

importScripts('shared/vote-core.js'); // createVote, castVote, ... 를 불러온다

// ---------- 상태 ----------
let currentVote = null; // 지금 진행 중이거나 막 끝난 투표
let zetaTabIds = []; // 투표 패널이 떠 있는 제타 탭들
let chatTabIds = []; // 채팅을 읽고 있는 치지직 탭들

// ---------- 저장 / 복구 ----------
async function loadState() {
  const saved = await chrome.storage.session.get('state');
  if (saved.state) {
    currentVote = saved.state.currentVote;
    zetaTabIds = saved.state.zetaTabIds;
    chatTabIds = saved.state.chatTabIds;
  }
}

function saveState() {
  chrome.storage.session.set({
    state: { currentVote: currentVote, zetaTabIds: zetaTabIds, chatTabIds: chatTabIds },
  });
}

const stateLoaded = loadState(); // 메시지를 처리하기 전에 복구가 끝나길 기다린다

// ---------- 탭 목록 관리 ----------
function addTab(list, tabId) {
  if (tabId !== null && !list.includes(tabId)) {
    list.push(tabId);
  }
}

function removeTab(tabId) {
  zetaTabIds = zetaTabIds.filter((id) => id !== tabId);
  chatTabIds = chatTabIds.filter((id) => id !== tabId);
  saveState();
}

// 탭이 닫히면 목록에서 뺀다
chrome.tabs.onRemoved.addListener(async (tabId) => {
  await stateLoaded;
  removeTab(tabId);
  sendSnapshotNow();
});

// ---------- 탭들에 보낼 요약본 ----------
function makeSnapshot() {
  if (!currentVote) {
    return { vote: null, counts: [], totalVoters: 0, chatConnected: chatTabIds.length };
  }

  // 닉네임 목록(voters)은 크고 개인정보라서 빼고 보낸다
  const voteWithoutVoters = Object.assign({}, currentVote);
  delete voteWithoutVoters.voters;

  return {
    vote: voteWithoutVoters,
    counts: countVotes(currentVote),
    totalVoters: Object.keys(currentVote.voters).length,
    chatConnected: chatTabIds.length,
  };
}

function sendSnapshotToAllTabs() {
  const message = { type: 'STATE', payload: makeSnapshot() };
  const allTabIds = zetaTabIds.concat(chatTabIds);
  for (const tabId of allTabIds) {
    // 보내기 실패 = 탭이 없어졌거나 다른 페이지로 이동함 → 목록에서 뺀다
    chrome.tabs.sendMessage(tabId, message).catch(() => removeTab(tabId));
  }
}

// 표가 1초에 수십 개 들어와도 화면 갱신은 0.25초에 한 번만 한다
let sendTimer = null;

function sendSnapshotSoon() {
  if (sendTimer !== null) return; // 이미 예약돼 있으면 그걸로 충분
  sendTimer = setTimeout(() => {
    sendTimer = null;
    sendSnapshotToAllTabs();
  }, 250);
}

function sendSnapshotNow() {
  clearTimeout(sendTimer);
  sendTimer = null;
  sendSnapshotToAllTabs();
}

// 투표가 바뀔 때마다 부른다
function onVoteChanged() {
  saveState();
  if (currentVote && currentVote.status === 'running') {
    sendSnapshotSoon(); // 진행 중 → 모아서 보냄
  } else {
    sendSnapshotNow(); // 시작/마감 같은 큰 변화 → 바로 보냄
  }
}

// ---------- 마감 타이머 ----------
// 서비스 워커가 살아 있으면 마감 시각에 자동으로 닫는다.
// (꺼져 있을 수도 있어서, 제타 패널도 1초마다 GET_STATE로 확인해준다)
let closeTimer = null;

function startCloseTimer() {
  clearTimeout(closeTimer);
  const msLeft = currentVote.endsAt - Date.now();
  closeTimer = setTimeout(() => {
    if (closeIfExpired(currentVote, Date.now())) onVoteChanged();
  }, msLeft + 50);
}

// ---------- 제타 채팅 iframe에 일 시키기 ----------
// 탭의 모든 프레임에 보내고, 입력창이 있는 프레임(zeta-frame.js)이 대답한다.
async function askZetaFrames(tabId, message) {
  try {
    const answer = await chrome.tabs.sendMessage(tabId, message);
    if (answer) return answer;
  } catch (error) {
    // 대답할 프레임이 없음
  }
  return { ok: false };
}

// ---------- 메시지 처리 ----------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender).then(sendResponse);
  return true; // "대답은 나중에(비동기로) 할게요"라는 뜻
});

async function handleMessage(message, sender) {
  await stateLoaded;

  const data = message.payload || {};
  const tabId = sender.tab ? sender.tab.id : null;
  const now = Date.now();

  switch (message.type) {
    // ----- 제타 패널이 보내는 메시지 -----
    case 'OVERLAY_HELLO': // 제타 패널이 처음 떴음
      addTab(zetaTabIds, tabId);
      saveState();
      return makeSnapshot();

    case 'GET_STATE': // 1초마다 상태 확인 (+ 마감 확인)
      if (closeIfExpired(currentVote, now)) onVoteChanged();
      return makeSnapshot();

    case 'VOTE_START':
      try {
        currentVote = createVote(data.question, data.options, data.durationSec, now);
      } catch (error) {
        return { ok: false, error: error.message };
      }
      startCloseTimer();
      onVoteChanged();
      return { ok: true, state: makeSnapshot() };

    case 'VOTE_CLOSE': // "지금 마감" 버튼
      if (closeVote(currentVote, now)) onVoteChanged();
      return makeSnapshot();

    case 'VOTE_RESOLVE_TIE': // 동점일 때 스트리머가 고름
      if (pickTieWinner(currentVote, data.index)) onVoteChanged();
      return makeSnapshot();

    case 'VOTE_RESET': // "새 투표" 버튼
      currentVote = null;
      onVoteChanged();
      return makeSnapshot();

    case 'INSERT_TEXT': // 결과를 제타 입력창에 넣어줘
      return askZetaFrames(tabId, { type: 'ZETA_INSERT', text: data.text });

    case 'READ_CHOICES': // 제타 화면의 선택지를 읽어줘
      return askZetaFrames(tabId, { type: 'ZETA_READ_CHOICES' });

    // ----- 표 (치지직 채팅과 데모 모드가 똑같이 이 길로 들어온다) -----
    case 'CAST': {
      if (data.source === 'chat') addTab(chatTabIds, tabId);
      const changed = castVote(currentVote, data.voter, data.number - 1, now); // !1 → 0번
      if (changed) onVoteChanged();
      return { ok: changed };
    }

    // ----- 치지직 채팅 탭이 처음 열림 -----
    case 'CHAT_HELLO':
      addTab(chatTabIds, tabId);
      saveState();
      sendSnapshotNow(); // 제타 패널에 "채팅 연결됨" 표시
      return makeSnapshot();

    default:
      return null;
  }
}
