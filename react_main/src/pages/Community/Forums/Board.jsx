import React, { useState, useEffect, useContext } from "react";
import { useParams, Link } from "react-router-dom";
import { ViewNavigate as Navigate } from "hooks/useViewActivity";
import axios from "axios";
import { Button } from "@mui/material";

import { useErrorAlert } from "../../../components/Alerts";
import { getPageNavFilterArg, PageNav } from "../../../components/Nav";
import { NameWithAvatar } from "../../User/UserWidgets";
import { Modal } from "../../../components/Modal";
import { VoteWidget } from "components/VoteWidget";
import { ViewsAndReplies } from "./Forums";
import { TextEditor } from "../../../components/Form";
import { Time } from "../../../components/Basic";
import { UserContext } from "../../../Contexts";
import { ListSkeleton } from "../../../components/Skeletons";

export default function Board(props) {
  const [boardInfo, setBoardInfo] = useState({});
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newThreadTitle, setNewThreadTitle] = useState("");
  const [newThreadContent, setNewThreadContent] = useState("");
  const [boardPage, setBoardPage] = useState(1);
  const sortType = "bumpDate";
  // const [sortType, setSortType] = useState("bumpDate");
  const [loaded, setLoaded] = useState(false);
  const [redirect, setRedirect] = useState();

  const { boardId } = useParams();
  const user = useContext(UserContext);
  const errorAlert = useErrorAlert();

  useEffect(() => {
    document.title = "Create Mafia Setup | UltiMafia";
  }, []);

  useEffect(() => {
    axios
      .get(`/api/forums/board/${boardId}`)
      .then((res) => {
        setBoardInfo(res.data);
        setLoaded(true);

        document.title = `${res.data.name} | UltiMafia`;

        props.updateForumNavInfo({
          type: "board",
          id: boardId,
          name: res.data.name,
        });
      })
      .catch((e) => {
        errorAlert(e);
        setRedirect("/community/forums");
      });
  }, [boardId]);

  useEffect(() => {
    if (loaded) {
      props.updateForumNavInfo({
        action: "board",
        id: boardInfo.id,
        name: boardInfo.name,
      });
    }
  }, [loaded, boardInfo]);

  function onCreateThreadClick() {
    setShowCreateModal(true);
  }

  function onBoardPageNav(page) {
    var filterArg = getPageNavFilterArg(
      page,
      boardPage,
      boardInfo.threads,
      sortType
    );

    if (filterArg == null) return;

    axios
      .get(`/api/forums/board/${boardId}?sortType=${sortType}&${filterArg}`)
      .then((res) => {
        if (res.data.threads.length > 0) {
          setBoardInfo(res.data);
          setBoardPage(page);
        }
      })
      .catch(errorAlert);
  }

  function threadRowsMap(thread) {
    const recentReplies = thread.recentReplies.map((reply) => (
      <div className="column-item" key={reply.id}>
        <NameWithAvatar
          small
          id={reply.author.id}
          name={reply.author.name}
          avatar={reply.author.avatar}
          vanityUrl={reply.author.vanityUrl}
          guest={reply.author.guest === true}
        />
        <Link
          className="reply-age"
          to={`/community/forums/thread/${thread.id}?reply=${reply.id}`}
        >
          <Time millisec={Date.now() - reply.postDate} />
          {` ago`}
        </Link>
      </div>
    ));

    return (
      <div
        className={`thread ${thread.deleted ? "deleted" : ""}`}
        key={thread.id}
      >
        <VoteWidget
          item={thread}
          itemType="thread"
          itemHolder={boardInfo}
          setItemHolder={setBoardInfo}
          itemKey="threads"
        />
        <div className="thread-info">
          <Link
            className="thread-title"
            to={`/community/forums/thread/${thread.id}`}
          >
            {thread.locked && <i className="fas fa-lock" />}
            {thread.pinned && <i className="fas fa-thumbtack" />}
            {thread.restricted && <i className="fas fa-user-lock" title="Restricted thread" />}
            {thread.title}
          </Link>
          <NameWithAvatar
            small
            id={thread.author.id}
            avatar={thread.author.avatar}
            name={thread.author.name}
            groups={thread.author.groups}
            vanityUrl={thread.author.vanityUrl}
            guest={thread.author.guest === true}
          />
          <div className="counts">
            <ViewsAndReplies
              viewCount={thread.viewCount || 0}
              replyCount={thread.replyCount || 0}
            />
          </div>
        </div>
        <div className="forum-column">
          <div className="column-title">Post Date</div>
          <div className="column-content">
            <div className="column-item center-item">
              <Time millisec={Date.now() - thread.postDate} />
              {` ago`}
            </div>
          </div>
        </div>
        <div className="forum-column three">
          <div className="column-title">Recent Replies</div>
          <div
            className={`column-content ${
              recentReplies.length === 0 ? "center-content" : ""
            }`}
          >
            {recentReplies.length === 0 && (
              <div className="column-item center-item">No replies yet</div>
            )}
            {recentReplies}
          </div>
        </div>
      </div>
    );
  }

  if (redirect) return <Navigate to={redirect} />;

  if (!loaded) return <ListSkeleton />;

  const threads = boardInfo.threads.map(threadRowsMap);
  const pinnedThreads = boardInfo.pinnedThreads.map(threadRowsMap);

  return (
    <div className="board-wrapper">
      <CreateThreadModal
        boardId={boardId}
        canCreateThread={user.perms.createThread}
        show={showCreateModal}
        setShow={setShowCreateModal}
        threadTitle={newThreadTitle}
        setThreadTitle={setNewThreadTitle}
        threadContent={newThreadContent}
        setThreadContent={setNewThreadContent}
        setRedirect={setRedirect}
      />
      <div className="board-info">
        <div className="board-title-wrapper">
          <i className={`fas fa-fw fa-${boardInfo.icon || "comments"} board-icon`} />
          <div className="board-title">{boardInfo.name}</div>
        </div>
        <Button
          className="create-thread"
          variant="contained"
          onClick={onCreateThreadClick}
          disabled={!user.perms.createThread || user.guest}
        >
          <i className="fas fa-plus" />
          Create Thread
        </Button>
      </div>
      {pinnedThreads.length > 0 && (
        <div className="threads pinned-threads span-panel">{pinnedThreads}</div>
      )}
      <PageNav inverted page={boardPage} onNav={onBoardPageNav} />
      <div className="threads span-panel">
        {threads.length > 0 && threads}
        {threads.length === 0 && "No threads yet"}
      </div>
      <PageNav inverted page={boardPage} onNav={onBoardPageNav} />
    </div>
  );
}

function CreateThreadModal(props) {
  const [includePoll, setIncludePoll] = useState(false);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState("");
  const [pollExpiration, setPollExpiration] = useState("");
  const [restricted, setRestricted] = useState(false);
  const [includePetition, setIncludePetition] = useState(false);
  const [petitionTitle, setPetitionTitle] = useState("");
  const [petitionBody, setPetitionBody] = useState("");

  const errorAlert = useErrorAlert();
  const header = "Create Thread";

  const content = (
    <div className="form">
      <div
        className="field-wrapper thread-title"
        style={{ width: "100%", minWidth: 0 }}
      >
        <label
          className="label"
          htmlFor={`create-thread-title-${props.boardId}`}
          style={{ display: "block" }}
        >
          Title
        </label>
        <input
          id={`create-thread-title-${props.boardId}`}
          type="text"
          value={props.threadTitle}
          onChange={onTitleChange}
          style={{
            display: "block",
            width: "100%",
            minWidth: 0,
            boxSizing: "border-box",
            font: "inherit",
          }}
        />
      </div>
      <TextEditor
        value={props.threadContent}
        onChange={props.setThreadContent}
      />
      <div className="field-wrapper">
        <div className="label">Create Poll</div>
        <div className="switch-wrapper">
          <Switch
            value={includePoll}
            onChange={(e) => setIncludePoll(e.target.value)}
          />
        </div>
      </div>
      {includePoll && (
        <>
          <div className="field-wrapper">
            <div className="label">Question</div>
            <input
              type="text"
              value={pollQuestion}
              onChange={(e) => setPollQuestion(e.target.value)}
              placeholder="What is your question?"
            />
          </div>
          <div className="field-wrapper">
            <div className="label">Options (comma-separated)</div>
            <input
              type="text"
              value={pollOptions}
              onChange={(e) => setPollOptions(e.target.value)}
              placeholder="Option 1, Option 2, Option 3"
            />
          </div>
          <div className="field-wrapper">
            <div className="label">Expires in</div>
            <input
              type="text"
              value={pollExpiration}
              onChange={(e) => setPollExpiration(e.target.value)}
              placeholder="Leave blank for no expiration"
            />
          </div>
        </>
      )}
      <div className="field-wrapper" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <input
          type="checkbox"
          checked={restricted}
          onChange={(e) => setRestricted(e.target.checked)}
        />
        <div className="label" style={{ margin: 0 }}>People List</div>
      </div>
      <div className="field-wrapper" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <input
          type="checkbox"
          checked={includePetition}
          onChange={(e) => setIncludePetition(e.target.checked)}
        />
        <div className="label" style={{ margin: 0 }}>Petition</div>
      </div>
      {includePetition && (
        <>
          <div className="field-wrapper">
            <div className="label">Petition Title</div>
            <input
              type="text"
              value={petitionTitle}
              onChange={(e) => setPetitionTitle(e.target.value)}
              placeholder="What is your petition?"
              maxLength={200}
            />
          </div>
          <div className="field-wrapper">
            <div className="label">Petition Body</div>
            <textarea
              value={petitionBody}
              onChange={(e) => setPetitionBody(e.target.value)}
              placeholder="Describe what you are petitioning for..."
              maxLength={5000}
              rows={4}
              style={{ width: "100%", resize: "vertical" }}
            />
          </div>
        </>
      )}
    </div>
  );

  const footer = (
    <div className="control">
      <Button className="post" variant="contained" onClick={onPostThread} disabled={!props.canCreateThread}>
        Post
      </Button>
      <Button className="cancel" variant="text" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );

  function onTitleChange(e) {
    props.setThreadTitle(e.target.value);
  }

  function onCancel() {
    props.setShow(false);
    setIncludePoll(false);
    setPollQuestion("");
    setPollOptions("");
    setPollExpiration("");
    setRestricted(false);
    setIncludePetition(false);
    setPetitionTitle("");
    setPetitionBody("");
  }

  function onPostThread() {
    if (!props.canCreateThread) return;
    const threadData = {
      board: props.boardId,
      title: props.threadTitle,
      content: props.threadContent,
    };

    // Add poll data if poll is included
    if (includePoll) {
      threadData.poll = {
        question: pollQuestion,
        options: pollOptions.split(/\s*,\s*/),
        expiration: pollExpiration || null,
      };
    }

    if (restricted) {
      threadData.restricted = true;
    }

    if (includePetition && petitionTitle.trim()) {
      threadData.petition = {
        title: petitionTitle.trim(),
        body: petitionBody,
      };
    }

    axios
      .post("/api/forums/thread", threadData)
      .then((res) => {
        props.setShow(false);
        props.setRedirect(`/community/forums/thread/${res.data}`);

        setIncludePoll(false);
        setPollQuestion("");
        setPollOptions("");
        setPollExpiration("");
        setRestricted(false);
        setIncludePetition(false);
        setPetitionTitle("");
        setPetitionBody("");
      })
      .catch(errorAlert);
  }

  return (
    <Modal
      className="create-thread"
      show={props.show}
      onBgClick={onCancel}
      header={header}
      content={content}
      footer={footer}
    />
  );
}

function Switch(props) {
  return (
    <div
      className={`switch ${props.value ? "on" : ""}`}
      onClick={() =>
        !props.disabled && props.onChange({ target: { value: !props.value } })
      }
    >
      <div className="track" />
      <div className="thumb" />
      <input type="hidden" value={props.value} />
    </div>
  );
}
