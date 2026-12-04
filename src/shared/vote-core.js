// ============================================================
// 투표 로직
// - 브라우저 기능을 전혀 쓰지 않아서 Node에서도 바로 테스트할 수 있어요.
// - 함수들은 투표 객체(vote)를 직접 고치고,
//   "뭔가 바뀌었는지"를 true / false로 알려줘요.
// ============================================================

const MAX_OPTIONS = 4; // 선택지 최대 개수
const MIN_OPTIONS = 2; // 선택지 최소 개수
const RECENT_LIMIT = 6; // 화면에 보여줄 최근 투표 개수

// 새 투표를 만든다.
function createVote(question, options, durationSec, now) {
  // 1) 빈 선택지는 버리고, 최대 4개까지만 남긴다
  const cleanOptions = [];
  for (const option of options) {
    const text = String(option || '').trim();
    if (text !== '' && cleanOptions.length < MAX_OPTIONS) {
      cleanOptions.push(text);
    }
  }
  if (cleanOptions.length < MIN_OPTIONS) {
    throw new Error('선택지는 2개 이상 필요해요');
  }

  // 2) 투표 시간은 5초 ~ 300초 사이로 맞춘다
  let seconds = Number(durationSec) || 30;
  if (seconds < 5) seconds = 5;
  if (seconds > 300) seconds = 300;

  return {
    id: 'v_' + now,
    question: String(question || '').trim(),
    options: cleanOptions,
    voters: {}, // { 닉네임: 선택지 번호(0부터) }  ← 한 사람 한 표의 핵심
    recent: [], // 최근 투표 [{ voter, index }, ...]
    startedAt: now,
    endsAt: now + seconds * 1000,
    status: 'running', // 'running'(진행 중) 또는 'ended'(끝)
    winner: null, // 이긴 선택지 번호. 아직 없거나 동점이면 null
    tied: [], // 동점일 때 후보 번호들
  };
}

// 한 표를 넣는다. index는 0부터 (채팅의 !1 → 0).
// 같은 사람이 다시 투표하면 마지막 표로 바뀐다.
function castVote(vote, voter, index, now) {
  if (!vote || vote.status !== 'running') return false;

  // 마감 시간이 지났으면 표를 받지 않고 이 김에 마감한다
  if (now >= vote.endsAt) {
    return closeVote(vote, now);
  }

  if (!voter) return false; // 닉네임이 없으면 중복 확인을 못 하니까 버림
  if (!Number.isInteger(index)) return false;
  if (index < 0 || index >= vote.options.length) return false; // 없는 번호

  vote.voters[voter] = index;

  vote.recent.unshift({ voter: voter, index: index }); // 맨 앞에 추가
  if (vote.recent.length > RECENT_LIMIT) {
    vote.recent.pop(); // 오래된 것 하나 버림
  }
  return true;
}

// 선택지별 표 수를 센다. 예: [3, 0, 5]
function countVotes(vote) {
  const counts = [];
  for (let i = 0; i < vote.options.length; i++) {
    counts.push(0);
  }
  for (const voter in vote.voters) {
    const index = vote.voters[voter];
    counts[index] = counts[index] + 1;
  }
  return counts;
}

// 투표를 마감하고 1등을 정한다.
function closeVote(vote, now) {
  if (!vote || vote.status !== 'running') return false;

  const counts = countVotes(vote);

  // 가장 많은 표 수
  let maxCount = 0;
  for (const count of counts) {
    if (count > maxCount) maxCount = count;
  }

  // 최다 득표 선택지들을 모은다
  const leaders = [];
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] === maxCount) leaders.push(i);
  }

  vote.status = 'ended';
  vote.endedAt = now;
  vote.winner = null;
  vote.tied = [];

  if (maxCount === 0) {
    // 아무도 투표 안 함 → 승자 없음
  } else if (leaders.length === 1) {
    vote.winner = leaders[0]; // 단독 1등
  } else {
    vote.tied = leaders; // 동점 → 스트리머가 골라야 함
  }
  return true;
}

// 동점일 때 스트리머가 고른 선택지로 확정한다.
function pickTieWinner(vote, index) {
  if (!vote || vote.status !== 'ended') return false;
  if (!vote.tied.includes(index)) return false; // 동점 후보가 아니면 무시

  vote.winner = index;
  vote.tied = [];
  return true;
}

// 시간이 다 됐으면 마감한다. (주기적으로 불러준다)
function closeIfExpired(vote, now) {
  if (vote && vote.status === 'running' && now >= vote.endsAt) {
    return closeVote(vote, now);
  }
  return false;
}

// Node 테스트에서 불러 쓸 수 있게 내보내기 (브라우저에서는 무시됨)
if (typeof module !== 'undefined') {
  module.exports = { createVote, castVote, countVotes, closeVote, pickTieWinner, closeIfExpired };
}
