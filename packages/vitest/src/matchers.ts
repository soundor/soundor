import { getTestRuntime, type TestNode } from '@soundor/test-runtime';
function describe(node: TestNode | null): string {
  if (!node) return 'no focused node';
  return `${node.type} #${node.id}${node.accessibility.label ? ` (${JSON.stringify(node.accessibility.label)})` : ''}`;
}

function connectedNode(received: unknown, matcher: string): TestNode {
  const runtime = getTestRuntime();
  if (!received || typeof received !== 'object' || !('runtime' in received))
    throw new TypeError(`${matcher} expects a Soundor node`);
  const node = received as TestNode;
  runtime.assertNode(node);
  if (runtime.nodes.get(node.id) !== node || !node.isConnected)
    throw new TypeError(
      `${matcher} requires a connected Soundor node from the current test`,
    );
  return node;
}

function state(
  received: unknown,
  matcher: string,
  flag: 'checked' | 'expanded',
) {
  const node = connectedNode(received, matcher);
  const actual = node.accessibility.state?.[flag];
  const pass = actual === true;
  return {
    pass,
    message: () =>
      `Expected ${describe(node)} ${pass ? 'not ' : ''}to be ${flag}. Actual ${flag}: ${actual ?? 'unset'}.`,
  };
}

export const soundorMatchers = {
  toHaveFocus(received: unknown) {
    const node = connectedNode(received, 'toHaveFocus');
    const focused = node.runtime.focusedNode();
    return {
      pass: focused === node,
      message: () =>
        `Expected ${describe(node)} ${focused === node ? 'not ' : ''}to have focus.\nActual focus: ${describe(focused)}`,
    };
  },

  toHaveValueText(received: unknown, expected: string | RegExp) {
    const node = connectedNode(received, 'toHaveValueText');
    const actual =
      node.accessibility.value?.text ??
      (node.type === 'input' ? node.value : undefined);
    const pass =
      actual !== undefined &&
      (typeof expected === 'string'
        ? actual === expected
        : new RegExp(expected).test(actual));
    return {
      pass,
      message: () =>
        `Expected ${describe(node)} ${pass ? 'not ' : ''}to have accessible value text ${typeof expected === 'string' ? JSON.stringify(expected) : expected}. Actual value text: ${JSON.stringify(actual) ?? 'unset'}.`,
    };
  },

  toBeChecked(received: unknown) {
    return state(received, 'toBeChecked', 'checked');
  },

  toBeExpanded(received: unknown) {
    return state(received, 'toBeExpanded', 'expanded');
  },
};
