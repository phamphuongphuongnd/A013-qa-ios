/** Render + find + tap helpers for the Studio tests (same style as the other screens' harnesses). */
import { act, type ReactElement } from 'react';
import { createRoot, type Root, type TestInstance } from 'test-renderer';

import { resetPushGuard } from '@/navigation/push';
import { ThemeProvider, type Scheme } from '@/theme';
import { ToastHost } from '@/ui';
import { resetToast } from '@/ui/Toast';

import { win } from './mocks';

let root: Root | null = null;

const native = jest.requireActual<{ default: { measureInWindow: jest.Mock } }>('@react-native/jest-preset/jest/MockNativeMethods').default;
const placeViews = () => native.measureInWindow.mockImplementation((cb: (x: number, y: number, w: number, h: number) => void) => cb(120, 400, 104, 96));

export async function render(el: ReactElement, opts: { scheme?: Scheme; width?: number; height?: number; fontScale?: number } = {}): Promise<TestInstance> {
  win.width = opts.width ?? 360;
  win.height = opts.height ?? 800;
  win.fontScale = opts.fontScale ?? 1;
  await unmount();
  resetPushGuard();
  placeViews();
  root = createRoot();
  await act(async () =>
    root!.render(
      <ThemeProvider mode={opts.scheme ?? 'light'}>
        {el}
        <ToastHost />
      </ThemeProvider>,
    ),
  );
  return root.container;
}

/** Same root, new element (the router reusing a screen with new params). */
export async function rerender(el: ReactElement, scheme: Scheme = 'light'): Promise<void> {
  await act(async () =>
    root!.render(
      <ThemeProvider mode={scheme}>
        {el}
        <ToastHost />
      </ThemeProvider>,
    ),
  );
}

export async function unmount(): Promise<void> {
  const r = root;
  root = null;
  if (r) await act(async () => r.unmount());
  resetToast();
}

export const settle = (ms = 30) => act(async () => void (await new Promise<void>((r) => setTimeout(r, ms))));
/** Run something that changes state outside a tap (engine events, promise answers). */
export const run = (f: () => unknown) =>
  act(async () => {
    f();
    await new Promise<void>((r) => setTimeout(r, 0));
  });

const textOf = (n: TestInstance | string): string => (typeof n === 'string' ? n : n.children.map((c) => textOf(c as TestInstance | string)).join(''));
export function texts(node: TestInstance): string[] {
  const out: string[] = [];
  const walk = (n: TestInstance | string) => {
    if (typeof n === 'string') return void out.push(n);
    if (n.type === 'Text') {
      const s = textOf(n);
      if (s) out.push(s);
      return;
    }
    n.children.forEach((c) => walk(c as TestInstance | string));
  };
  walk(node);
  return out;
}

const host = (n: TestInstance) => typeof n.type === 'string';
export const allById = (c: TestInstance, id: string) => c.queryAll((n) => host(n) && n.props.testID === id);
export const has = (c: TestInstance, id: string) => allById(c, id).length > 0;
export function byId(c: TestInstance, id: string): TestInstance {
  const n = allById(c, id)[0];
  if (!n) throw new Error(`no testID "${id}" in: ${texts(c).join(' | ')}`);
  return n;
}
export const label = (c: TestInstance, id: string) => String(byId(c, id).props.accessibilityLabel ?? '');
export const allByLabel = (c: TestInstance, l: string, role?: string) =>
  c.queryAll((n) => host(n) && n.props.accessibilityLabel === l && (!role || n.props.accessibilityRole === role));
export function byLabel(c: TestInstance, l: string, role?: string): TestInstance {
  const n = allByLabel(c, l, role)[0];
  if (!n) throw new Error(`no label "${l}"${role ? ` (${role})` : ''}`);
  return n;
}

export const tap = (n: TestInstance) => act(async () => void n.props.onClick?.({ stopPropagation() {}, nativeEvent: {} }));
/** Long press, the way a screen reader asks for it (the tile offers a 'longpress' action). */
export const longPress = (n: TestInstance) => act(async () => void n.props.onAccessibilityAction?.({ nativeEvent: { actionName: 'longpress' } }));
/** One slider step up / down (TalkBack swipe): onChange + onCommit. */
export const nudge = (n: TestInstance, up = true) =>
  act(async () => void n.props.onAccessibilityAction?.({ nativeEvent: { actionName: up ? 'increment' : 'decrement' } }));
export const type = (n: TestInstance, text: string) => act(async () => void n.props.onChangeText(text));
export const silentButtons = (c: TestInstance) =>
  c.queryAll((n) => host(n) && typeof n.props.onClick === 'function' && n.props.accessible !== false && !n.props.accessibilityLabel);
