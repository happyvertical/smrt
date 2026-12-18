import { expect, it } from 'vitest';
import {
  answerFraming,
  answerToolCall,
  assistantAnswer,
} from './answer-boundary.ts';

it.each([
  ['<think>private sentinel</think>Public answer', 'Public answer'],
  ['private sentinel</think>Public answer', 'Public answer'],
  ['private sentinel</thinking>', ''],
  ['<think>private sentinel', ''],
  ['<think origin=raw>private sentinel</think>Public answer', ''],
  [
    '<think>quoted `</think>` private sentinel</think>Public answer',
    'Public answer',
  ],
  ['<think>private sentinel</analysis>Public answer', ''],
  ['<think>private sentinel<think>more</think>Public answer', ''],
  ['private sentinel</thi', ''],
  ['Normal answer', 'Normal answer'],
  [
    'Use `<think>` and `</think>` as sample tags.',
    'Use `<think>` and `</think>` as sample tags.',
  ],
  [
    '```xml\n<think>literal</think>\n```',
    '```xml\n<think>literal</think>\n```',
  ],
  [
    '<think>private sentinel with `token`</think>```xml\n<think>literal</think>\n```',
    '```xml\n<think>literal</think>\n```',
  ],
  ['```xml\nprivate sentinel</think>', ''],
])('normalizes the observed textual protocol %#', (input, expected) => {
  expect(assistantAnswer(input, 'qwen')).toBe(expected);
});

it('uses the answer model to recognize Qwen through native and compatible transport', () => {
  expect(answerFraming('qwen3:4b')).toBe('qwen');
  expect(answerFraming('ollama/qwen3-4b')).toBe('qwen');
  expect(answerFraming('claude-3')).toBe('structured');
  expect(
    assistantAnswer('private sentinel</think>Possible answer', 'structured'),
  ).toBe('');
});

it('keeps an opaque signature without persisting reasoning blocks', () => {
  expect(
    answerToolCall({
      id: 'one',
      type: 'function',
      function: { name: 'read', arguments: '{}' },
      thoughtSignature: 'YWJjZA==',
      thinkingBlocks: [
        { type: 'thinking', thinking: 'private sentinel', signature: 'opaque' },
      ],
    }),
  ).toEqual({
    id: 'one',
    type: 'function',
    function: { name: 'read', arguments: '{}' },
    thoughtSignature: 'YWJjZA==',
  });
});
