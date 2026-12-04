import assert from 'node:assert/strict';
import test from 'node:test';
import { anonymizeCandidateText } from '../server/hiring/candidate-privacy.ts';

test('masks supplied identity and contact details before AI prompts', () => {
  const text = anonymizeCandidateText(
    'Иван Иванов\nivan@example.com\nТелефон +7 (999) 123-45-67\nОпыт: 5 лет с ROS2',
    'Иван Иванов',
    'ivan@example.com',
  );
  assert(!text.includes('Иван Иванов'));
  assert(!text.includes('ivan@example.com'));
  assert(!text.includes('+7 (999) 123-45-67'));
  assert.match(text, /5 лет с ROS2/u);
});
