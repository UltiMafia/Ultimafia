import React, { useContext, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";

import { emotify } from "components/Emotes";
import { MediaEmbed } from "pages/User/UserWidgets";
import { SiteInfoContext } from "../Contexts";
import { InlineRoleMention } from "./Roles";

// The component that renders markdown owns the stylesheet for it. It was
// previously imported only by Form.jsx, so after the route-level code splitting
// it was not guaranteed to be loaded on every page that renders markdown.
import "css/markdown.css";

// Spoiler component that hides content until clicked
function Spoiler({ children }) {
  const [revealed, setRevealed] = useState(false);

  return (
    <span
      onClick={() => setRevealed(!revealed)}
      style={{
        backgroundColor: revealed ? "transparent" : "#AC2222",
        color: revealed ? "inherit" : "transparent",
        cursor: "pointer",
        padding: "0 2px",
        borderRadius: "3px",
        userSelect: revealed ? "auto" : "none",
        transition: "all 0.1s ease",
      }}
      title={revealed ? "Click to hide" : "Click to reveal spoiler"}
    >
      {children}
    </span>
  );
}

// Function to parse ||spoiler|| syntax and convert to Spoiler components
function spoilerify(children) {
  if (!children) return children;

  function transform(nodeChildren) {
    return nodeChildren.flatMap((child, idx) => {
      if (typeof child !== "string") return child;

      const parts = [];
      const regex = /\|\|(.+?)\|\|/g;
      let lastIndex = 0;
      let match;

      while ((match = regex.exec(child)) !== null) {
        // Add text before the spoiler
        const before = child.slice(lastIndex, match.index);
        if (before) parts.push(before);

        // Add the spoiler component
        parts.push(
          <Spoiler key={`spoiler-${idx}-${match.index}`}>{match[1]}</Spoiler>
        );

        lastIndex = regex.lastIndex;
      }

      // Add remaining text after last spoiler
      const after = child.slice(lastIndex);
      if (after) parts.push(after);

      return parts.length ? parts : child;
    });
  }

  return transform(Array.isArray(children) ? children : [children]);
}

// Function to parse {color:value}text{/color} syntax
// Only accepts hex color codes (#RGB, #RRGGBB, #RRGGBBAA)
function colorify(children) {
  if (!children) return children;

  function transform(nodeChildren) {
    return nodeChildren.flatMap((child, idx) => {
      if (typeof child !== "string") return child;

      const parts = [];
      const regex = /\{color:([^}]+)\}(.+?)\{\/color\}/g;
      let lastIndex = 0;
      let match;

      while ((match = regex.exec(child)) !== null) {
        const before = child.slice(lastIndex, match.index);
        if (before) parts.push(before);

        const colorValue = match[1].trim();
        // Validate hex color code: #RGB, #RRGGBB, or #RRGGBBAA
        const isValidHex =
          /^#([A-Fa-f0-9]{3}|[A-Fa-f0-9]{6}|[A-Fa-f0-9]{8})$/.test(colorValue);

        if (isValidHex) {
          parts.push(
            <span
              key={`color-${idx}-${match.index}`}
              style={{ color: colorValue }}
            >
              {match[2]}
            </span>
          );
        } else {
          // If invalid hex, don't apply color - just return the text
          parts.push(match[2]);
        }

        lastIndex = regex.lastIndex;
      }

      const after = child.slice(lastIndex);
      if (after) parts.push(after);

      return parts.length ? parts : child;
    });
  }

  return transform(Array.isArray(children) ? children : [children]);
}

// Function to parse {size:value}text{/size} syntax
// Only accepts numbers (px), with min 8 and max 72
function sizeify(children) {
  if (!children) return children;

  function transform(nodeChildren) {
    return nodeChildren.flatMap((child, idx) => {
      if (typeof child !== "string") return child;

      const parts = [];
      const regex = /\{size:([^}]+)\}(.+?)\{\/size\}/g;
      let lastIndex = 0;
      let match;

      while ((match = regex.exec(child)) !== null) {
        const before = child.slice(lastIndex, match.index);
        if (before) parts.push(before);

        // Parse the size value and remove 'px' if present
        const sizeValue = match[1].trim().replace("px", "");
        const sizeNum = parseInt(sizeValue, 10);

        // Validate and clamp between 8 and 72
        if (!isNaN(sizeNum)) {
          const clampedSize = Math.max(8, Math.min(72, sizeNum));
          parts.push(
            <span
              key={`size-${idx}-${match.index}`}
              style={{ fontSize: `${clampedSize}px` }}
            >
              {match[2]}
            </span>
          );
        } else {
          // If invalid number, don't apply size - just return the text
          parts.push(match[2]);
        }

        lastIndex = regex.lastIndex;
      }

      const after = child.slice(lastIndex);
      if (after) parts.push(after);

      return parts.length ? parts : child;
    });
  }

  return transform(Array.isArray(children) ? children : [children]);
}

// Function to parse {center}text{/center} syntax
function centerify(children) {
  if (!children) return children;

  function transform(nodeChildren) {
    return nodeChildren.flatMap((child, idx) => {
      if (typeof child !== "string") return child;

      const parts = [];
      const regex = /\{center\}(.+?)\{\/center\}/g;
      let lastIndex = 0;
      let match;

      while ((match = regex.exec(child)) !== null) {
        const before = child.slice(lastIndex, match.index);
        if (before) parts.push(before);

        parts.push(
          <div
            key={`center-${idx}-${match.index}`}
            style={{ textAlign: "center" }}
          >
            {match[1]}
          </div>
        );

        lastIndex = regex.lastIndex;
      }

      const after = child.slice(lastIndex);
      if (after) parts.push(after);

      return parts.length ? parts : child;
    });
  }

  return transform(Array.isArray(children) ? children : [children]);
}

function mentionify(children, tagColorMap) {
  if (!children) return children;

  function transform(nodeChildren) {
    return nodeChildren.flatMap((child, idx) => {
      if (typeof child !== "string") return child;

      const parts = [];
      // Only match button-inserted pings: @!TagName (role) or @:Username (user)
      const regex = /@([!:])([\w-]+)/g;
      let lastIndex = 0;
      let match;

      while ((match = regex.exec(child)) !== null) {
        const before = child.slice(lastIndex, match.index);
        if (before) parts.push(before);

        const isRole = match[1] === "!";
        const name = match[2];
        const tagColor = isRole && tagColorMap && tagColorMap[name.toLowerCase()];

        if (isRole) {
          parts.push(
            <span
              key={`mention-${idx}-${match.index}`}
              className="forum-mention forum-mention-tag"
              style={tagColor ? { backgroundColor: tagColor } : {}}
            >
              @{name}
            </span>
          );
        } else {
          parts.push(
            <span
              key={`mention-${idx}-${match.index}`}
              className="forum-mention forum-mention-user"
            >
              @{name}
            </span>
          );
        }

        lastIndex = regex.lastIndex;
      }

      const after = child.slice(lastIndex);
      if (after) parts.push(after);

      return parts.length ? parts : child;
    });
  }

  return transform(Array.isArray(children) ? children : [children]);
}

// Building the role-name regex is expensive, and every markdown paragraph
// used to rebuild it on every render. Cache it per roles array.
const roleMatcherCache = new WeakMap();

function getRoleMatcher(roles) {
  if (!Array.isArray(roles) || roles.length === 0) return null;
  let matcher = roleMatcherCache.get(roles);
  if (matcher) return matcher;

  const names = roles.map((r) => r.name).sort((a, b) => b.length - a.length);
  if (names.length === 0) return null;
  const nameMap = new Map(roles.map((r) => [r.name.toLowerCase(), r.name]));
  const pattern = names
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  matcher = {
    nameMap,
    // Use negative lookbehind and lookahead to exclude matches adjacent to apostrophes
    regex: new RegExp(`(?<!')\\b(${pattern})\\b(?!')`, "gi"),
  };
  roleMatcherCache.set(roles, matcher);
  return matcher;
}

function roleifyMarkdown(children, siteInfo) {
  if (!children) return children;
  const matcher = getRoleMatcher(siteInfo?.roles?.Mafia);
  if (!matcher) return children;
  const { nameMap, regex } = matcher;

  function transform(nodeChildren) {
    return nodeChildren.map((child, idx) => {
      if (typeof child !== "string") return child;
      const parts = [];
      let lastIndex = 0;
      regex.lastIndex = 0;
      let match = regex.exec(child);
      while (match) {
        const before = child.slice(lastIndex, match.index);
        if (before) parts.push(before);
        const matched = match[0];
        // Normalize to canonical role name (correct case)
        const canonical = nameMap.get(matched.toLowerCase()) || matched;
        parts.push(
          <InlineRoleMention
            roleName={canonical}
            key={`${idx}-${match.index}`}
          />
        );
        lastIndex = regex.lastIndex;
        match = regex.exec(child);
      }
      const after = child.slice(lastIndex);
      if (after) parts.push(after);
      return parts.length ? parts : child;
    });
  }

  return transform(Array.isArray(children) ? children : [children]);
}

const MentionTagColorContext = React.createContext(null);

// Module-level component identities matter: defining these inline made every
// CustomMarkdown render unmount and recreate each paragraph's DOM.
function MarkdownLink(properties) {
  const { node, ...rest } = properties;
  return (
    <a
      href={properties.href}
      rel="noopener noreferrer nofollow"
      {...rest}
    >
      {properties.children}
    </a>
  );
}

function MarkdownImage(properties) {
  return <MediaEmbed mediaUrl={properties.src} />;
}

function MarkdownParagraph(properties) {
  const siteInfo = useContext(SiteInfoContext);
  const tagColorMap = useContext(MentionTagColorContext);
  const { node, className, ...rest } = properties;
  // div, not p: MediaEmbed and {center} render block divs.
  // <p><div> is invalid HTML; Safari/Chrome repair it and React
  // puts it back, which flashes p tags and can lock the donor page.
  //
  // Carries md-paragraph so the .md-content paragraph rules still apply.
  // Switching the tag silently dropped them, and the `margin: 1em 0`
  // that replaced them was not equivalent: the stylesheet asks for no
  // top margin, 15px below, and none at all on the last paragraph.
  return (
    <div
      {...rest}
      className={["md-paragraph", className].filter(Boolean).join(" ")}
    >
      {roleifyMarkdown(
        emotify(
          mentionify(
            colorify(sizeify(centerify(spoilerify(properties.children)))),
            tagColorMap
          )
        ),
        siteInfo
      )}
    </div>
  );
}

const markdownComponents = {
  a: MarkdownLink,
  img: MarkdownImage,
  p: MarkdownParagraph,
};

function CustomMarkdown(props) {
  // Build a lowercase-keyed map of tag text → color for mention coloring
  const tagColorMap = useMemo(
    () =>
      props.mentionTags
        ? Object.fromEntries(props.mentionTags.map((t) => [t.text.toLowerCase(), t.color]))
        : null,
    [props.mentionTags]
  );

  return (
    <MentionTagColorContext.Provider value={tagColorMap}>
      <ReactMarkdown components={markdownComponents}>
        {props.children}
      </ReactMarkdown>
    </MentionTagColorContext.Provider>
  );
}

export default React.memo(CustomMarkdown);
