import React, { useContext, useEffect, useRef, useState } from "react";
import "css/buttons.css";
import "css/host.css";
import "css/deck.css";
import "css/play.css";
import { useLocation, Link } from "react-router-dom";
import { ViewNavigate as Navigate, useViewNavigate as useNavigate } from "hooks/useViewActivity";
import { useErrorAlert } from "../../../components/Alerts";
import { UserContext, SiteInfoContext } from "../../../Contexts";
import axios from "axios";
import { ItemList, filterProfanity } from "../../../components/Basic";
import { PageNav, SearchBar } from "../../../components/Nav";
import { camelCase } from "../../../utils";
import { Button, Typography } from "@mui/material";
import { LatestRequest } from "../../../lib/latestRequest";
import { Loading } from "../../../components/Loading";

export default function WordDeckSelector() {
  const [listType, setListType] = useState("featured");
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [searchVal, setSearchVal] = useState("");
  const [decks, setDecks] = useState([]);
  const [selDeck, setSelDeck] = useState({});
  const [slots, setSlots] = useState({ owned: 0, purchased: 0 });
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const listRequest = useRef(new LatestRequest());

  const location = useLocation();
  const navigate = useNavigate();
  const errorAlert = useErrorAlert();

  const user = useContext(UserContext);

  useEffect(() => {
    document.title = "Word Decks | UltiMafia";
    return () => listRequest.current.invalidate();
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);

    if (params.get("deck")) {
      const request = listRequest.current.begin();
      axios
        .get(`/api/wordDeck/${encodeURIComponent(params.get("deck"))}`, { signal: request.signal })
        .then((res) => {
          if (!request.isCurrent()) return;
          res.data.name = filterProfanity(res.data.name, user.settings);
          setSelDeck(res.data);
          setDecks([res.data]);
          setPageCount(1);
          setListType("id");
          setLoading(false);
        })
        .catch((error) => {
          if (!request.isCurrent()) return;
          setLoading(false);
          setLoadFailed(true);
          errorAlert(error);
        });
    } else getDeckList(listType, page);
  }, []);

  useEffect(() => {
    if (!user.loggedIn) return;
    axios
      .get("/api/wordDeck/slots/info")
      .then((res) => setSlots(res.data))
      .catch(() => {});
  }, [user.loggedIn]);

  function getDeckList(listType, page, query) {
    const request = listRequest.current.begin();
    setLoading(true);
    setLoadFailed(false);
    setListType(listType);
    axios
      .get(
        `/api/wordDeck/${camelCase(listType)}`,
        { params: { page, query: query || "" }, signal: request.signal }
      )
      .then((res) => {
        if (!request.isCurrent()) return;
        setPage(page);
        setDecks(res.data.decks);
        setPageCount(res.data.pages);
        setLoading(false);
      })
      .catch((error) => {
        if (!request.isCurrent()) return;
        setLoadFailed(true);
        setLoading(false);
        errorAlert(error);
      });
  }

  function onHostNavClick(listType) {
    setSearchVal("");
    getDeckList(listType, 1);
  }

  function onSearchInput(query) {
    setSearchVal(query);

    if (query.length) getDeckList("search", 1, query);
    else getDeckList("featured", 1);
  }

  function onPageNav(page) {
    var args = [listType, page];

    if (searchVal.length) args.push(searchVal);

    getDeckList(...args);
  }

  function onSelectDeck(deck) {
    setSelDeck(deck);
    localStorage.setItem("hostOptions.wordDeck", deck.id);
  }

  function onEditDeck(deck) {
    navigate(`/play/createWordDeck?edit=${deck.id}`);
  }

  function onDelDeck(deck) {
    if (!window.confirm(`Delete "${deck.name}"?`)) return;
    axios
      .post("/api/wordDeck/delete", { id: deck.id })
      .then(() => {
        getDeckList(listType, page, searchVal);
      })
      .catch(errorAlert);
  }

  const hostButtonLabels = ["Featured", "Popular", "Yours"];
  const hostButtons = hostButtonLabels.map((label) => (
    <Button variant="text" size="small"
      aria-pressed={listType.toLowerCase() === label.toLowerCase()}
      onClick={() => onHostNavClick(label)}
      key={label}
    >{label}</Button>
  ));

  return (
    <div className="span-panel main host deck-browser">
      <Typography variant="h2">Word decks</Typography>
      <div className="bot-bar">
        {hostButtons}
        <SearchBar
          value={searchVal}
          placeholder="🔎 Word Deck Name"
          onInput={onSearchInput}
        />
        <Button component={Link} to="/play/createWordDeck" sx={{ ml: "auto" }}>
          Create New Word Deck
        </Button>
      </div>
      {user.loggedIn && (
        <div
          className="deck-slots-info"
          style={{ padding: "8px 16px", display: "flex", alignItems: "center" }}
        >
          <Typography variant="body2">
            Slots: {slots.owned} / {slots.purchased}
          </Typography>
          <Link
            to="/user/shop?buy=wordDeck"
            style={{ marginLeft: 12, fontSize: "0.85rem" }}
          >
            Buy more slots
          </Link>
        </div>
      )}
      {loading ? <Loading small /> : loadFailed ? <Typography>Could not load word decks.</Typography> : decks.length === 0 ? <Typography>No word decks found.</Typography> : <ItemList
        items={decks}
        map={(deck) => {
          return (
            <WordDeckRow
              deck={deck}
              sel={selDeck}
              listType={listType}
              onSelect={onSelectDeck}
              onEdit={onEditDeck}
              onDel={onDelDeck}
              odd={decks.indexOf(deck) % 2 === 1}
              decks={decks}
              setDecks={setDecks}
              key={deck.id}
            />
          );
        }}
        empty="No word decks"
      />}
      {!loading && !loadFailed && <PageNav page={page} maxPage={pageCount} onNav={onPageNav} />}
    </div>
  );
}

function WordDeckRow(props) {
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const [redirect, setRedirect] = useState(false);

  const deck = props.deck;
  const wordPreview = deck.wordPreview || deck.words || [];
  const wordCount = deck.wordCount != null ? deck.wordCount : (deck.words || []).length;
  const previewText = wordPreview.slice(0, 5).join(", ");

  if (redirect) return <Navigate to={redirect} />;

  return (
    <div className={`row ${props.odd ? "odd" : ""}`}>
      <div className="deck-wrapper">
        <div className="deck deck-listing">
          <div
            className={`deck-cover ${deck.coverPhoto ? "" : "no-cover"}`}
            style={
              deck.coverPhoto
                ? {
                    backgroundImage: `url(/uploads${deck.coverPhoto}?t=${siteInfo.cacheVal})`,
                  }
                : undefined
            }
          />
          <div className="deck-listing-info">
            <Typography className="deck-name">
              {filterProfanity(deck.name || "", user.settings)}
            </Typography>
            {deck.description ? (
              <Typography
                variant="body2"
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  opacity: 0.75,
                  fontStyle: "italic",
                }}
                title={deck.description}
              >
                {filterProfanity(deck.description, user.settings)}
              </Typography>
            ) : null}
            <div className="deck-preview-row">
              <Typography
                variant="body2"
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  flex: 1,
                  marginRight: 8,
                  opacity: 0.85,
                }}
                title={previewText}
              >
                {previewText || <em>(no preview)</em>}
              </Typography>
              <span className="deck-profile-count">
                {wordCount} {wordCount === 1 ? "word" : "words"}
              </span>
            </div>
          </div>
        </div>
      </div>
      <div className="deck-buttons-wrapper">
        {user.loggedIn && (
          <Button size="small" variant="text"
            onClick={() => {
              setRedirect(`/play/host?wordDeck=${deck.id}`);
            }}
          >Host</Button>
        )}
        {user.loggedIn && props.listType === "Yours" && !deck.isDefault && (
          <Button size="small" variant="text"
            onClick={() => props.onEdit(deck)}
          >Edit</Button>
        )}
        {user.loggedIn && (
          <Button size="small" variant="text"
            onClick={() => {
              navigator.clipboard.writeText(deck.id);
              siteInfo.showAlert("Copied deck ID to clipboard", "success");
            }}
          >Copy ID</Button>
        )}
        {user.loggedIn && props.listType === "Yours" && !deck.isDefault && (
          <Button size="small" variant="text" color="error"
            onClick={() => props.onDel(deck)}
          >Delete</Button>
        )}
      </div>
    </div>
  );
}
