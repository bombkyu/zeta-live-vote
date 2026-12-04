// 투표 로직 / 채팅 파싱 단위 테스트
// 실행: node --test test/unit.test.js

const test = require('node:test');
const assert = require('node:assert');
const { createVote, castVote, countVotes, closeVote, pickTieWinner } = require('../src/shared/vote-core.js');
const { parseVoteNumber } = require('../src/shared/chat-parse.js');

test('채팅 파싱', () => {
  assert.equal(parseVoteNumber('!1'), 1);
  assert.equal(parseVoteNumber(' !2 고백해 '), 2);
  assert.equal(parseVoteNumber('! 3'), 3);
  assert.equal(parseVoteNumber('！4'), 4);
  assert.equal(parseVoteNumber('2'), 2);
  assert.equal(parseVoteNumber('!12'), null);
  assert.equal(parseVoteNumber('12'), null);
  assert.equal(parseVoteNumber('2번이 좋은데'), null);
  assert.equal(parseVoteNumber('ㅋㅋ !1'), null);
  assert.equal(parseVoteNumber('!0'), null);
  assert.equal(parseVoteNumber(''), null);
  assert.equal(parseVoteNumber(null), null);
});

test('빈 선택지는 버리고 2개 미만이면 에러', () => {
  const vote = createVote('', ['a', ' ', 'b', ''], 30, 0);
  assert.deepEqual(vote.options, ['a', 'b']);
  assert.throws(() => createVote('', ['a', ''], 30, 0));
});

test('한 사람 한 표, 다시 치면 바뀜, 범위 밖은 무시', () => {
  const vote = createVote('', ['a', 'b', 'c'], 30, 0);
  castVote(vote, '철수', 0, 1);
  castVote(vote, '영희', 1, 2);
  castVote(vote, '철수', 1, 3);
  assert.equal(castVote(vote, '민수', 3, 4), false); // 4번 선택지 없음
  assert.equal(castVote(vote, '', 0, 5), false); // 닉네임 없음
  assert.deepEqual(countVotes(vote), [0, 2, 0]);
  assert.equal(vote.recent[0].voter, '철수');
});

test('마감 후 표는 무시, 시간이 지나면 자동 마감', () => {
  const vote = createVote('', ['a', 'b'], 10, 0);
  castVote(vote, 'x', 0, 5000);
  castVote(vote, 'y', 1, 10000); // 마감 시각 → 표 대신 마감
  assert.equal(vote.status, 'ended');
  assert.equal(vote.winner, 0);
  assert.equal(castVote(vote, 'z', 1, 11000), false);
  assert.deepEqual(countVotes(vote), [1, 0]);
});

test('동점이면 스트리머가 고른다', () => {
  const vote = createVote('', ['a', 'b', 'c'], 30, 0);
  castVote(vote, 'x', 0, 1);
  castVote(vote, 'y', 2, 2);
  closeVote(vote, 3);
  assert.equal(vote.winner, null);
  assert.deepEqual(vote.tied, [0, 2]);
  assert.equal(pickTieWinner(vote, 1), false); // 동점 후보가 아니면 무시
  pickTieWinner(vote, 2);
  assert.equal(vote.winner, 2);
});

test('아무도 투표 안 하면 승자 없음', () => {
  const vote = createVote('', ['a', 'b'], 30, 0);
  closeVote(vote, 1);
  assert.equal(vote.winner, null);
  assert.deepEqual(vote.tied, []);
});
