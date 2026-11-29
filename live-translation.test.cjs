const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createLiveTranslationBuffer } = require('./zhiyun-subtitles.user.js');

const cue = (original, receivedAt, previousOriginal = '', liveId = 'live:1') => ({ original, receivedAt, previousOriginal, liveId });

test('translates a growing stable fragment before the row settles and keeps it until the full result', () => {
  const buffer = createLiveTranslationBuffer(), translations = new Map();
  const get = entry => translations.get(entry.id);
  const first = cue('The teacher is explaining', 100);
  assert.equal(buffer.update(first, 100, 'zh'), null);
  const growing = cue('The teacher is explaining the concept', 300, first.original);
  const preview = buffer.update(growing, 300, 'zh');
  assert.equal(preview.text, first.original);
  translations.set(preview.id, '老师正在解释');
  assert.equal(buffer.render(growing, 400, 'zh', get), '片段译文：老师正在解释');

  const complete = cue('The teacher is explaining the concept of value.', 550, growing.original);
  const full = buffer.update(complete, 550, 'zh');
  assert.equal(full.text, complete.original);
  assert.notEqual(full.id, preview.id);
  assert.equal(buffer.render(complete, 560, 'zh', get), '片段译文：老师正在解释');
  assert.equal(buffer.update(cue(complete.original+' And more.', 575, complete.original), 575, 'zh'), full);
  translations.set(full.id, '老师正在解释价值的概念。');
  assert.equal(buffer.render(complete, 650, 'zh', get), '老师正在解释价值的概念。');
});

test('coalesces letter updates, avoids broken English words and does not confuse decimals with clauses', () => {
  const buffer = createLiveTranslationBuffer();
  assert.equal(buffer.update(cue('The students should return', 1, 'The students should ret'), 1, 'zh'), null);
  assert.equal(buffer.update(cue('Value equals 3.14 times this', 21, 'Value equals 3.'), 21, 'zh'), null);
  const phrase = buffer.update(cue('The students should return, starting', 101, 'The students should return'), 101, 'zh');
  assert.equal(phrase.text, 'The students should return,');
  const draft = cue('The students should return, starting the new lesson', 400, 'The students should return, starting the new');
  assert.equal(buffer.update(draft, 1190, 'zh'), phrase);
  assert.equal(buffer.update(draft, 1201, 'zh').text, draft.original);
});

test('renders nothing from a superseded row or a prefix invalidated by a recognition correction', () => {
  const buffer = createLiveTranslationBuffer();
  const first = cue('The teacher says the price will rise.', 100);
  const old = buffer.update(first, 100, 'zh');
  const get = entry => entry.id===old.id?'老师说价格会上涨。':'';
  const corrected = cue('The teacher says the price will fall.', 250, first.original);
  assert.equal(buffer.update(corrected, 250, 'zh'), null);
  assert.equal(buffer.render(corrected, 250, 'zh', get), '');
  const next = cue(first.original, 400, '', 'live:2');
  assert.notEqual(buffer.update(next, 400, 'zh').id, old.id);
  assert.equal(buffer.render(next, 400, 'zh', get), '');
  buffer.reset();
  assert.equal(buffer.render(first, 800, 'zh', get), '');
});

test('starts short unpunctuated text after a brief pause and supports an already complete Chinese clause', () => {
  const buffer = createLiveTranslationBuffer();
  const short = cue('Welcome', 200);
  assert.equal(buffer.update(short, 949, 'zh'), null);
  assert.equal(buffer.update(short, 950, 'zh').text, 'Welcome');
  const chinese = cue('老师现在为大家讲解课程的第一部分，还会继续说明', 1000, '', 'live:2');
  assert.equal(buffer.update(chinese, 1000, 'en').text, '老师现在为大家讲解课程的第一部分，');
  assert.equal(buffer.update(cue('这本来就是中文。', 1050, '', 'live:3'), 1050, 'zh'), null);
});
