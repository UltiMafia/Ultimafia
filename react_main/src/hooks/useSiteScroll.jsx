import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

export function useSiteScroll(active, phone) {
  const wrapper = useRef(null);
  const positions = useRef(new Map());
  const { key, pathname, hash } = useLocation();
  const navigation = useNavigationType();

  useLayoutEffect(() => {
    if (!active || !wrapper.current) return;
    const scroller = phone ? wrapper.current : document.scrollingElement;
    const events = phone ? scroller : window;
    const saved = positions.current;
    const initialTop = navigation === "POP" ? undefined : 0;
    const top = hash ? undefined : saved.get(key) ?? initialTop;
    const maxScroll = () => scroller.scrollHeight - scroller.clientHeight;
    let observer;

    // The phone frame has no native history restoration. On either layout
    // a loading placeholder can also clamp a restored position to zero.
    const stopRestoring = () => {
      observer?.disconnect();
      observer = undefined;
    };
    if (top !== undefined) {
      scroller.scrollTop = top;
      if (top > maxScroll()) {
        observer = new ResizeObserver(() => {
          if (top > maxScroll()) return;
          stopRestoring();
          scroller.scrollTop = top;
        });
        observer.observe(wrapper.current.querySelector(".inner-container"));
      }
    }

    // Record before the outgoing page unmounts and changes the scroll range.
    const remember = () => {
      // A collapsed page emits a scroll event even without user input.
      if (observer && scroller.scrollTop >= maxScroll() - 1) return;
      stopRestoring();
      saved.set(key, scroller.scrollTop);
    };
    saved.set(key, top ?? scroller.scrollTop);
    if (saved.size > 100) saved.delete(saved.keys().next().value);
    events.addEventListener("scroll", remember);
    return () => {
      events.removeEventListener("scroll", remember);
      observer?.disconnect();
    };
  }, [active, phone, key, pathname, hash, navigation]);

  return wrapper;
}
