import { useCallback, useEffect, useRef } from "react";
import { Keyboard, TextInput, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from "react-native";

type Measurable = { measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void };

/**
 * Keeps the focused text field — and `extra` points below it, enough for the
 * submit button that usually follows — visible above the keyboard inside a
 * ScrollView. Android 15+ is edge-to-edge (no window resize), and React
 * Native does not scroll a focused field into view on its own.
 *
 * Spread the returned props onto the ScrollView.
 */
export function useFocusedInputVisible(extra = 112) {
  const ref = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);

  const reveal = useCallback(() => {
    const input = TextInput.State.currentlyFocusedInput() as unknown as Measurable | null;
    const scroll = ref.current as unknown as (Measurable & { scrollTo(options: { y: number; animated: boolean }): void }) | null;
    if (!input || !scroll) return;
    scroll.measureInWindow((_sx, scrollTop, _sw, scrollHeight) => {
      input.measureInWindow((_ix, inputTop, _iw, inputHeight) => {
        if (!scrollHeight) return;
        const visibleBottom = scrollTop + scrollHeight;
        const wanted = inputTop + inputHeight + extra;
        if (wanted > visibleBottom) {
          // Never scroll the field itself off the top.
          const delta = Math.min(wanted - visibleBottom, Math.max(0, inputTop - scrollTop - 12));
          if (delta > 0) scroll.scrollTo({ y: offset.current + delta, animated: true });
        } else if (inputTop < scrollTop) {
          scroll.scrollTo({ y: Math.max(0, offset.current - (scrollTop - inputTop) - 12), animated: true });
        }
      });
    });
  }, [extra]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Wait for the keyboard padding (KeyboardSafeView / Sheet) to lay out first.
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(reveal, 140);
    };
    const shown = Keyboard.addListener("keyboardDidShow", schedule);
    return () => {
      shown.remove();
      if (timer) clearTimeout(timer);
    };
  }, [reveal]);

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y;
  }, []);

  return { ref, onScroll, scrollEventThrottle: 16 as const, revealFocusedInput: reveal };
}
