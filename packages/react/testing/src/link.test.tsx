import { Link, Text, View } from '@soundor/react';
import {
  render,
  screen,
  testHost,
  userEvent,
  advanceTime,
} from '@soundor/testing-library/react';
import { openURL } from 'soundor:host';
import { root } from 'soundor:ui';
import { describe, expect, it, vi } from 'vitest';

async function show(element: React.ReactNode) {
  return render(element, { container: root });
}

describe('Link', () => {
  it('opens its page on a click, Enter, Space and activate', async () => {
    await show(<Link href="https://soundor.dev/docs">soundor.dev</Link>);
    const user = userEvent.setup(),
      link = screen.getByRole('link', { name: 'soundor.dev' });
    expect(link.focusable).toBe(true);
    expect(link.style.cursor).toBe('pointer');

    await user.click(link);
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    await user.accessibilityAction(link, 'activate');
    await vi.waitFor(() =>
      expect(testHost.openedURLs()).toEqual(
        Array(4).fill('https://soundor.dev/docs'),
      ),
    );
  });

  it('gives its state to style and children, and calls onPress', async () => {
    const onPress = vi.fn<(event: Event) => void>();
    await show(
      <Link
        href="mailto:hello@example.com"
        onPress={onPress}
        style={({ hovered }) => ({ color: hovered ? '#ffffff' : '#88ccff' })}
      >
        {({ focusVisible }) => (focusVisible ? '[Write]' : 'Write')}
      </Link>,
    );
    const user = userEvent.setup();
    const link = screen.getByRole('link', { name: 'Write' });
    expect(link.style.color).toBe('#88ccff');
    await user.pointer({ target: link });
    expect(link.style.color).toBe('#ffffff');
    expect(link.style.cursor).toBe('pointer');
    await user.click(link);
    expect(onPress).toHaveBeenCalledOnce();
    expect(testHost.openedURLs()).toEqual(['mailto:hello@example.com']);
    await user.tab();
    expect(screen.getByRole('link', { name: '[Write]' })).toBe(link);
  });

  it('reports what could not be opened', async () => {
    const onOpenError = vi.fn<(error: unknown) => void>();
    await show(
      <Link href="file:///etc/passwd" onOpenError={onOpenError}>
        Files
      </Link>,
    );
    await userEvent.setup().click(screen.getByRole('link', { name: 'Files' }));
    await vi.waitFor(() => expect(onOpenError).toHaveBeenCalledOnce());
    expect(onOpenError.mock.calls[0]![0]).toEqual(
      new TypeError(
        'openURL(): only http:, https: and mailto: URLs can be opened, not file:',
      ),
    );
    expect(testHost.openedURLs()).toEqual([]);
  });

  it('is not pressable, nor focusable, while disabled', async () => {
    await show(
      <Link href="https://soundor.dev" disabled>
        soundor.dev
      </Link>,
    );
    const link = screen.getByRole('link', { name: 'soundor.dev' });
    expect(link.focusable).toBe(false);
    await userEvent.setup().click(link);
    expect(testHost.openedURLs()).toEqual([]);
  });

  it('cannot be inside a Text', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      show(
        <Text>
          Read <Link href="https://soundor.dev">the docs</Link>
        </Text>,
      ),
    ).rejects.toThrow('<Link> cannot be inside <Text>');
    vi.restoreAllMocks();
    await show(
      <View style={{ flexDirection: 'row', gap: 4 }}>
        <Text>Read</Text>
        <Link href="https://soundor.dev">the docs</Link>
      </View>,
    );
    expect(screen.getByRole('link', { name: 'the docs' })).toBeDefined();
  });
});

describe('openURL', () => {
  it('opens only in response to user input, which it consumes', async () => {
    await expect(openURL('https://soundor.dev')).rejects.toMatchObject({
      name: 'NotAllowedError',
    });
    await show(<View accessible accessibilityLabel="Panel" focusable />);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Panel'));
    await openURL('https://soundor.dev');
    await expect(openURL('https://soundor.dev/again')).rejects.toMatchObject({
      name: 'NotAllowedError',
    });
    await user.keyboard('a');
    await advanceTime(5001);
    await expect(openURL('https://soundor.dev/late')).rejects.toMatchObject({
      name: 'NotAllowedError',
    });
    expect(testHost.openedURLs()).toEqual(['https://soundor.dev/']);
  });
});
