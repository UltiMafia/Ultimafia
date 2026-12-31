import { useLayoutEffect } from "react";

function documentRoot() {
  return document.documentElement;
}

// Publish an element's rendered height as a CSS custom property so fixed
// overlays can clear a measured bottom bar without assuming its height.
export function usePublishedHeight(ref, property, targetFor = documentRoot, enabled = true) {
  useLayoutEffect(() => {
    const element = ref.current;
    const target = enabled && element ? targetFor(element) : null;
    if (!target) return undefined;

    const publish = () =>
      target.style.setProperty(property, `${element.getBoundingClientRect().height}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    window.addEventListener("resize", publish);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", publish);
      target.style.removeProperty(property);
    };
  }, [ref, property, targetFor, enabled]);
}
