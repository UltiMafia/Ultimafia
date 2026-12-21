import React, { useEffect, useState } from "react";
import axios from "axios";
import { Link } from "react-router-dom";

import { Stack, Skeleton, Typography, Box } from "@mui/material";
import { Avatar } from "pages/User/UserWidgets";
import { Time } from "components/Basic";
import LobbySidebarPanel from "pages/Play/LobbyBrowser/LobbySidebarPanel";
import { useViewActive } from "../hooks/useViewActivity";

const rowHeight = 44;
const replyLimit = 5;
// Reserve the same rows and Stack spacing even when the API returns fewer replies.
const replyHeight = (theme) =>
  `calc(${rowHeight * replyLimit}px + ${theme.spacing(replyLimit - 1)})`;

function ActivityRowSkeleton() {
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        minWidth: 0,
        minHeight: rowHeight,
      }}
    >
      <Skeleton variant="circular" width={20} height={20} />
      <Box sx={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
        <Skeleton variant="text" width="72%" height={20} />
        <Skeleton variant="text" width="34%" height={16} />
      </Box>
    </Box>
  );
}

function ForumActivitySkeleton() {
  return (
    <LobbySidebarPanel title="Forum Activity">
      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
        Newest Thread
      </Typography>
      <Stack spacing={1} sx={{ mb: 1 }}>
        <ActivityRowSkeleton />
      </Stack>
      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
        Recent Replies
      </Typography>
      <Stack spacing={1}>
        {Array.from({ length: replyLimit }).map((_, index) => (
          <ActivityRowSkeleton key={index} />
        ))}
      </Stack>
    </LobbySidebarPanel>
  );
}

export function RecentForumReplies() {
  const active = useViewActive();
  const [newestThreads, setNewestThreads] = useState([]);
  const [recentReplies, setRecentReplies] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const fetchForumActivity = async () => {
      try {
        const res = await axios.get("/api/forums/categories");
        const categories = res.data || [];

        const threads = [];
        const replies = [];

        for (const cat of categories) {
          for (const board of cat.boards || []) {
            // Newest threads
            for (const thread of board.newestThreads || []) {
              threads.push({
                kind: "thread",
                date: thread.postDate,
                title: thread.title,
                threadId: thread.id,
                replyId: null,
                user: thread.author,
              });
            }

            // Recent replies
            for (const reply of board.recentReplies || []) {
              replies.push({
                kind: "reply",
                date: reply.postDate,
                title: reply.thread?.title,
                threadId: reply.thread?.id,
                replyId: reply.id,
                user: reply.author,
              });
            }
          }
        }

        if (cancelled) return;

        threads.sort((a, b) => (b.date || 0) - (a.date || 0));
        replies.sort((a, b) => (b.date || 0) - (a.date || 0));
        setNewestThreads(threads.slice(0, 1));
        setRecentReplies(replies.slice(0, replyLimit));
      } catch (e) {
        // Silently ignore; show empty state below
        if (!cancelled) {
          setNewestThreads([]);
          setRecentReplies([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    // Fetch immediately on mount
    fetchForumActivity();

    // Poll every 30 seconds for updates
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") fetchForumActivity();
    }, 30000);

    // Cleanup interval and mounted status on unmount
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [active]);

  if (loading) return <ForumActivitySkeleton />;

  return (
    <LobbySidebarPanel title="Forum Activity">
      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
        Newest Thread
      </Typography>
      {newestThreads.length === 0 ? (
        <Typography variant="body2" sx={{ mb: 1, minHeight: rowHeight }}>
          No recent threads.
        </Typography>
      ) : (
        <Stack spacing={1} sx={{ mb: 1, minHeight: rowHeight }}>
          {newestThreads.map((item) => {
            const link = `/community/forums/thread/${item.threadId}`;
            return (
              <Box
                key={`thread-${item.threadId}-${item.date}`}
                sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}
              >
                <Avatar
                  small
                  hasImage={item.user?.avatar}
                  id={item.user?.id}
                  name={item.user?.name}
                />
                <Box
                  sx={{
                    display: "flex",
                    flexDirection: "column",
                    minWidth: 0,
                    flex: 1,
                  }}
                >
                  <Link
                    to={link}
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      display: "block",
                    }}
                  >
                    {item.title}
                  </Link>
                  {item.date ? (
                    <Typography variant="caption" color="text.secondary">
                      <Time millisec={Date.now() - (item.date || 0)} /> ago
                    </Typography>
                  ) : null}
                </Box>
              </Box>
            );
          })}
        </Stack>
      )}

      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
        Recent Replies
      </Typography>
      {recentReplies.length === 0 ? (
        <Typography variant="body2" sx={{ minHeight: replyHeight }}>No recent replies.</Typography>
      ) : (
        <Stack spacing={1} sx={{ minHeight: replyHeight }}>
          {recentReplies.map((item) => {
            const link = `/community/forums/thread/${item.threadId}?reply=${item.replyId}`;
            return (
              <Box
                key={`reply-${item.replyId}-${item.date}`}
                sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}
              >
                <Avatar
                  small
                  hasImage={item.user?.avatar}
                  id={item.user?.id}
                  name={item.user?.name}
                />
                <Box
                  sx={{
                    display: "flex",
                    flexDirection: "column",
                    minWidth: 0,
                    flex: 1,
                  }}
                >
                  <Link
                    to={link}
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      display: "block",
                    }}
                  >
                    {item.title}
                  </Link>
                  <Typography variant="caption" color="text.secondary">
                    <Time millisec={Date.now() - (item.date || 0)} /> ago
                  </Typography>
                </Box>
              </Box>
            );
          })}
        </Stack>
      )}
    </LobbySidebarPanel>
  );
}
