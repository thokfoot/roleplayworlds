import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, Banknote, Compass, Flag, Languages, Play, Plus, Sparkles,
  Shield, ShieldCheck, Users, X
} from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { storyCopy } from '../i18n/storyCopy.js';
import { bookText } from '../i18n/catalogUi.js';
import { getHeroArtUrl, getWorldArtUrl, imgUrl } from '../lib/art';
import { genreLabel } from '../lib/genres.js';
import { ALL_LANGUAGES, availableLanguages, filterWorlds, languageLabel } from '../lib/discoveryFilters';
import { ChipRow, SectionHeading } from './ui';
import { LiveRoomRow, RoomFullNotice, isRoomFull, useSampleLiveRooms } from './LiveRoomRow.jsx';

// The three onboarding steps, each with a picture so the flow reads at a glance.
const HOW_STEPS = [
  { id: 'world', titleKey: 'landing.howChooseTitle', copyKey: 'landing.howChooseCopy', image: '/worlds/midnight-train.jpg' },
  { id: 'character', titleKey: 'landing.howCharacterTitle', copyKey: 'landing.howCharacterCopy', image: '/steps/step-2-character.jpg' },
  { id: 'together', titleKey: 'landing.howTogetherTitle', copyKey: 'landing.howTogetherCopy', image: '/steps/step-3-story.jpg' }
];

const POPULAR_GENRES = 4;
const HERO_SLIDE_MS = 6000;

// Every hero slide stays mounted so the change is a cross-fade, not a swap.
function HeroArt({ slides, index, imgClassName = '' }) {
  return slides.map((art, slideIndex) => (
    <img
      key={art}
      src={art}
      alt=""
      onError={(e) => { e.currentTarget.style.display = 'none'; }}
      className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-1000 ${imgClassName} ${
        slideIndex === index ? 'opacity-100' : 'opacity-0'
      }`}
    />
  ));
}

function CategoryChips({ categories, counts = {}, active, onSelect, expanded, onToggle, allLabel }) {
  const { t } = useI18n();
  const visible = expanded ? categories : categories.slice(0, POPULAR_GENRES + 1);
  const hasMore = categories.length > POPULAR_GENRES + 1;
  return (
    <>
      {visible.map((cat) => (
        <button
          key={cat}
          type="button"
          aria-pressed={active === cat}
          onClick={() => onSelect(cat)}
          className="rw-chip shrink-0"
        >
          {cat === 'All' ? (allLabel || t('rooms.filterAll')) : cat}
          {/* The count tells the reader a genre has stories before the tap. */}
          {counts[cat] ? (
            <span className="ml-1.5 inline-block text-[11px] font-semibold tabular-nums opacity-65">{counts[cat]}</span>
          ) : null}
        </button>
      ))}
      {hasMore ? (
        <button type="button" aria-expanded={expanded} onClick={onToggle} className="rw-chip shrink-0">
          {expanded ? t('nav.less') : t('nav.more')}
        </button>
      ) : null}
    </>
  );
}

// The index opens a book of front pages: every story up to the chosen one fills
// the spreads, two front pages per spread. The right page folds over the spine
// from right to left and stacks on the turned side. The chosen story settles on
// the last spread, so its page also shows how often that story has run and how
// many versions of it exist.
const COVERS_PER_LEAF = 2;
const STORY_FLIP_MS = 650;
// A reader whose phone asks for reduced motion still gets a page turn, only a
// short one: without it the book opens on its last page with no sign that the
// pages moved.
const STORY_REDUCED_FLIP_MS = 260;
// The opening riffle always turns this many pages, however deep or shallow the
// chosen story sits in the index. A short book wraps around to do it.
const STORY_RIFFLE_MAX = 5;
// The first flip starts almost at once, so the book does not sit still after
// the index page has folded away.
const STORY_RIFFLE_START_MS = 120;
const STORY_TURN_MS = 2200;
const STORY_SETTLE_MS = 60;
const BOOK_CLOSE_MS = 460;
const STORY_SOLO_MS = 900;
const STORY_SOLO_OUT_MS = 520;
const SWIPE_MIN_PX = 42;

// The book opens under the sticky header instead of somewhere off screen.
function scrollPastChrome(element) {
  if (!element || typeof window === 'undefined') return;
  // The app ships a desktop and a mobile header; only one of them is visible.
  const header = Array.from(document.querySelectorAll('header'))
    .find((node) => node.getBoundingClientRect().height > 0);
  const offset = (header ? header.getBoundingClientRect().height : 0) + 10;
  const top = element.getBoundingClientRect().top + window.scrollY - offset;
  // A smooth move reads as the book coming up, not a sudden jump of the page.
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: Math.max(0, top), behavior: reduced ? 'auto' : 'smooth' });
}

// The index lives on book pages of the same size as a story page. A page holds
// as many rows as fit with air around them; the rest go on the next page, which
// turns by swipe, by a tap on the paper, or by the arrows. A picked row is
// marked first, then the index folds away.
const INDEX_ROWS_PER_PAGE = { base: 7, sm: 20, lg: 20 };

// The picked row flashes, then the index page and a few story pages turn over
// their left hinge one after the other before the chosen story opens. The CSS
// uses the same numbers (rw-page-turn, rw-fold-sheet): 160ms lead, 480ms turn
// and a 240ms stagger, which is half a turn, so a page starts turning exactly
// when the page above it reaches edge-on. The chosen story shows on the sheet
// under the turning pages, so the last page turns away to the story itself, not
// to blank paper. The story book takes over when that last page is edge-on.
const FOLD_SHEETS = 5;
const FOLD_LEAD_MS = 160;
const FOLD_STAGGER_MS = 240;
const FOLD_FALL_MS = 480;
const FOLD_TOTAL_MS = FOLD_LEAD_MS + FOLD_SHEETS * FOLD_STAGGER_MS + FOLD_FALL_MS / 2;

// The page shrinks on a short screen, so the row count follows the height too.
// Otherwise the last rows of a full page sit under the paper edge.
function indexRowsPerPage(width, height) {
  if (width >= 1024) {
    if (height < 620) return 12;
    if (height < 720) return 16;
    return INDEX_ROWS_PER_PAGE.lg;
  }
  if (width >= 640) return height < 620 ? 14 : INDEX_ROWS_PER_PAGE.sm;
  return INDEX_ROWS_PER_PAGE.base;
}

function IndexBook({ themes, liveSlugs, appLanguage, selected, onPick }) {
  const { t } = useI18n();
  const bookRef = useRef(null);
  const spreadRef = useRef(null);
  // On a phone the paper height is measured from the screen, so the whole book
  // stays above the fixed bottom bar. Null means the CSS size (desktop).
  const [paperH, setPaperH] = useState(null);
  const [perPage, setPerPage] = useState(() => (
    typeof window === 'undefined'
      ? INDEX_ROWS_PER_PAGE.base
      : indexRowsPerPage(window.innerWidth, window.innerHeight)
  ));
  const [page, setPage] = useState(0);
  const [turnDir, setTurnDir] = useState('next');
  const gesture = useRef(null);
  const listRef = useRef(null);
  const pickingRef = useRef(false);
  const pickTimers = useRef([]);
  const [pickedIdx, setPickedIdx] = useState(null);
  const [picking, setPicking] = useState(null);
  // Bumped on every resize so the row count is measured again for the new page.
  const [sizeTick, setSizeTick] = useState(0);

  useEffect(() => () => {
    pickTimers.current.forEach((timer) => clearTimeout(timer));
    pickTimers.current = [];
  }, []);

  // Mark the row at once, then turn the index page and the story pages over
  // the left hinge of the book.
  const pickStory = (idx) => {
    if (pickingRef.current) return;
    pickingRef.current = true;
    setPickedIdx(idx);
    // Load the chosen cover now, so the story page has its art ready when the
    // last page turns away instead of showing a blank card.
    const chosenTheme = themes[idx];
    const chosenCover = chosenTheme
      ? (chosenTheme.thumbnail_url || getWorldArtUrl(chosenTheme.slug))
      : '';
    if (chosenCover) new Image().src = imgUrl(chosenCover, 480);
    // The page turn always plays, also on phones that ask for reduced motion;
    // otherwise the story swaps in with no page turn at all.
    const pool = themes
      .map((item) => imgUrl(item.thumbnail_url || getWorldArtUrl(item.slug), 480))
      .filter(Boolean);
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const sheets = Array.from({ length: FOLD_SHEETS }, (_, step) => ({
      key: step,
      src: pool.length ? pool[step % pool.length] : ''
    }));
    setPicking({ sheets, cover: chosenCover });
    pickTimers.current.push(setTimeout(() => {
      pickingRef.current = false;
      setPicking(null);
      onPick(idx);
    }, FOLD_TOTAL_MS));
  };

  useEffect(() => {
    const update = () => {
      setPerPage(indexRowsPerPage(window.innerWidth, window.innerHeight));
      setSizeTick((tick) => tick + 1);
    };
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // The phone screen is read again on resize and rotation. The paper shrinks
  // until the book bottom sits above the bottom bar, and the row fit below
  // then shows as many stories as the smaller paper holds.
  useLayoutEffect(() => {
    const measure = () => {
      if (window.innerWidth >= 1024) { setPaperH(null); return; }
      const book = bookRef.current;
      const spread = spreadRef.current;
      if (!book || !spread) return;
      const nav = document.querySelector('[data-mobile-nav]');
      const navH = nav ? nav.getBoundingClientRect().height : 0;
      const header = document.querySelector('[data-mobile-header]');
      const headerH = header ? header.getBoundingClientRect().height : 0;
      const docTop = book.getBoundingClientRect().top + window.scrollY;
      // Room from the book top (page not scrolled) to the bottom bar.
      const roomAtTop = window.innerHeight - navH - docTop - 10;
      // Room when the book is scrolled up under the header.
      const roomOnScreen = window.innerHeight - headerH - navH - 12;
      // If the book is far down the page (for example the live rooms list is
      // open), use the screen room so the book never becomes too small.
      const room = roomAtTop >= 250 ? Math.min(roomAtTop, roomOnScreen) : roomOnScreen;
      if (room <= 0) { setPaperH(null); return; }
      const chrome = book.offsetHeight - spread.offsetHeight;
      const next = Math.max(140, Math.round(room - chrome));
      setPaperH((prev) => (prev === next ? prev : next));
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    // A list that opens above the book moves it down, so measure again then.
    let observer = null;
    if (typeof ResizeObserver !== 'undefined' && document.querySelector('main')) {
      observer = new ResizeObserver(measure);
      observer.observe(document.querySelector('main'));
    }
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      observer?.disconnect();
    };
  }, []);

  const pages = useMemo(() => {
    const chunks = [];
    for (let start = 0; start < themes.length; start += perPage) {
      chunks.push(themes
        .slice(start, start + perPage)
        .map((item, offset) => ({ item, idx: start + offset })));
    }
    return chunks.length ? chunks : [[]];
  }, [themes, perPage]);

  const current = Math.min(page, pages.length - 1);
  // Every story fits this sheet, so the rows may share the full paper height.
  const fillSheet = pages.length === 1 && perPage >= themes.length;
  // Up to four pages sit in one stack. Only their right edges show: the front
  // page is the shortest, and each page behind it reaches a step further right.
  // A tap on a page edge turns to that page.
  const INDEX_STACK_STEP = 7;
  const stackIndexes = [];
  for (let step = Math.min(3, pages.length - 1 - current); step >= 0; step -= 1) {
    stackIndexes.push(current + step);
  }
  const frontRight = pages.length > 1 ? 3 * INDEX_STACK_STEP : 0;

  // The paper is as tall as the window allows, so the row count is measured,
  // not guessed: find how many rows fit the real page and show that many.
  useLayoutEffect(() => {
    // Stretched rows always fill the sheet, so there is nothing to measure.
    if (fillSheet) return;
    const list = listRef.current;
    if (!list) return;
    const firstRow = list.querySelector('li');
    if (!firstRow) return;
    const styles = window.getComputedStyle(list);
    const gap = parseFloat(styles.rowGap) || 0;
    const columns = Math.max(1, styles.gridTemplateColumns.split(' ').filter(Boolean).length);
    const rowHeight = firstRow.getBoundingClientRect().height + gap;
    if (!rowHeight) return;
    const fit = columns * Math.max(1, Math.floor((list.clientHeight + gap) / rowHeight));
    if (fit >= 2 && fit !== perPage) setPerPage(fit);
  }, [perPage, themes, sizeTick, fillSheet, paperH]);

  const turnTo = (next) => {
    if (next < 0 || next >= pages.length || next === current) return;
    setTurnDir(next > current ? 'next' : 'prev');
    setPage(next);
  };

  // No pointer capture here: capturing on pointerdown retargets the click to the
  // paper, so a real tap on a story row never reaches the row's own button.
  const gestureProps = {
    onPointerDown: (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      gesture.current = { x: event.clientX, y: event.clientY, at: Date.now() };
    },
    onPointerUp: (event) => {
      const start = gesture.current;
      gesture.current = null;
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy)) {
        turnTo(dx < 0 ? current + 1 : current - 1);
        return;
      }
      // A tap on a row picks that story; a tap on a page edge turns to it;
      // a tap on any other empty space turns the page forward.
      if (Math.abs(dx) >= 14 || Math.abs(dy) >= 14 || Date.now() - start.at >= 800) return;
      const sheet = event.target.closest?.('[data-index-sheet]');
      if (sheet) {
        turnTo(Number(sheet.getAttribute('data-index-sheet')));
        return;
      }
      const row = event.target.closest?.('[data-index-row]');
      if (row) {
        row.click();
        return;
      }
      if (event.target.closest?.('button, a')) return;
      turnTo(current + 1);
    },
    onPointerCancel: () => { gesture.current = null; }
  };

  return (
    <div className="rw-book rw-index-book" ref={bookRef} {...gestureProps}>
      <div className="rw-book-bar">
        {pages.length > 1 ? <span className="rw-book-counter">{current + 1} / {pages.length}</span> : null}
        {pages.length > 1 ? (
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={t('worlds.prevAria')}
            disabled={current === 0}
            onClick={() => turnTo(current - 1)}
            className="rw-btn rw-btn-quiet h-9 w-9 min-h-0 p-0 disabled:opacity-30"
          >
            <ArrowRight className="h-3.5 w-3.5 rotate-180" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={t('worlds.nextAria')}
            disabled={current === pages.length - 1}
            onClick={() => turnTo(current + 1)}
            className={`rw-btn rw-btn-quiet rw-book-next h-9 w-9 min-h-0 p-0 disabled:opacity-30${current < pages.length - 1 ? ' rw-book-next-pulse' : ''}`}
          >
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        ) : null}
      </div>

      <div className="rw-book-deck">
        <div className="rw-book-pages">
          <div
            role="button"
            tabIndex={0}
            aria-label={bookText(appLanguage, 'swipe')}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                turnTo(current + 1);
              }
              if (e.key === 'ArrowLeft') { e.preventDefault(); turnTo(current - 1); }
            }}
            className="rw-book-spread rw-book-spread-single"
            ref={spreadRef}
            style={paperH ? { height: paperH, aspectRatio: 'auto' } : undefined}
          >
            <div className="rw-index-stack">
              {stackIndexes.map((pageIndex) => {
                const depth = pageIndex - current;
                const right = frontRight - depth * INDEX_STACK_STEP;
                if (pageIndex !== current) {
                  return (
                    <button
                      type="button"
                      key={`sheet-${pageIndex}`}
                      className="rw-book-page rw-index-single rw-index-sheet rw-index-sheet-back"
                      style={{ right }}
                      data-index-sheet={pageIndex}
                      aria-label={`${bookText(appLanguage, 'index')} ${pageIndex + 1}`}
                      onClick={(event) => { event.stopPropagation(); turnTo(pageIndex); }}
                    >
                      <span className="rw-book-page-frame" aria-hidden="true" />
                      <span className="rw-index-folio">{pageIndex + 1}</span>
                    </button>
                  );
                }
                return (
                  <div
                    key={current}
                    className={`rw-book-page rw-index-single rw-index-sheet rw-index-sheet-front${picking ? ' rw-index-sheet-picked' : ''}`}
                    style={{ right, '--fold-delay': `${FOLD_LEAD_MS}ms` }}
                  >
                    <span className="rw-book-page-frame" aria-hidden="true" />
                    <div className={`rw-index-page rw-index-page-${turnDir}`}>
                      <p className="rw-index-heading">{bookText(appLanguage, 'index')}</p>
                      <p className="rw-index-hint">{t('home.indexHint')}</p>
                      <ul className={`rw-index-list${fillSheet ? ' rw-index-list-fill' : ''}`} ref={listRef}>
                        {pages[current].map(({ item, idx }) => {
                          const chosen = idx === selected;
                          return (
                            <li key={item.id}>
                              <button
                                type="button"
                                data-index-row="true"
                                title={storyCopy(item.slug, appLanguage)?.title || item.title}
                                onClick={(event) => { event.stopPropagation(); pickStory(idx); }}
                                className={`rw-index-row${chosen ? ' rw-index-row-chosen' : ''}${pickedIdx === idx ? ' rw-index-row-flash' : ''}`}
                              >
                                <span className="rw-index-row-no">{String(idx + 1).padStart(2, '0')}</span>
                                {liveSlugs.has(item.slug) ? (
                                  <span className="rw-index-live" title={t('events.live')} aria-hidden="true" />
                                ) : null}
                                <span className="rw-index-row-title">
                                  {storyCopy(item.slug, appLanguage)?.title || item.title}
                                </span>
                                <ArrowRight className="rw-index-row-go" aria-hidden="true" />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                      <span className="rw-index-folio">{current + 1}</span>
                    </div>
                  </div>
                );
              })}
              {picking ? (
                <div className="rw-fold-stage" aria-hidden="true" style={{ right: frontRight }}>
                  <span
                    className="rw-fold-base"
                    style={picking.cover ? {
                      backgroundImage: `linear-gradient(180deg, rgba(11, 8, 19, 0) 45%, rgba(11, 8, 19, 0.82) 100%), url("${picking.cover}")`
                    } : undefined}
                  />
                  {picking.sheets.map((sheet, step) => (
                    <span
                      key={sheet.key}
                      className="rw-fold-sheet"
                      style={{
                        zIndex: 40 - step,
                        '--fold-delay': `${FOLD_LEAD_MS + (step + 1) * FOLD_STAGGER_MS}ms`,
                        backgroundImage: sheet.src
                          ? `linear-gradient(125deg, rgba(252, 246, 234, 0.24) 0%, rgba(244, 232, 212, 0.38) 46%, rgba(214, 190, 154, 0.56) 100%), url("${sheet.src}")`
                          : undefined
                      }}
                    >
                      <span className="rw-fold-shade" />
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {pages.length > 1 ? <p className="rw-book-hint">{bookText(appLanguage, 'swipe')}</p> : null}
      <p className="rw-book-hint">{bookText(appLanguage, 'tap')}</p>
    </div>
  );
}


function StoryBook({ theme, covers = [], liveRoom, onOpen, onOpenRoom, onClose, skipIntro = false, closing = false }) {
  const { t, appLanguage, formatNumber } = useI18n();
  const bookRef = useRef(null);
  const backRef = useRef(null);
  // The way back pulses only while it is on screen.
  const [backVisible, setBackVisible] = useState(false);

  const leaves = useMemo(() => {
    const stack = covers.length ? covers : [theme];
    const rows = [];
    for (let index = 0; index < stack.length; index += COVERS_PER_LEAF) {
      rows.push(stack
        .slice(index, index + COVERS_PER_LEAF)
        .map((item, offset) => ({ item, folio: index + offset + 1 })));
    }
    return rows;
  }, [covers, theme]);

  const total = leaves.length;
  // The riffle turns STORY_RIFFLE_MAX pages and stops on the chosen story. A
  // book with fewer spreads starts the turn early and wraps around the end, so
  // every story opens after the same five flips.
  const riffleFrom = total > 1
    ? (((total - 1 - STORY_RIFFLE_MAX) % total) + total) % total
    : 0;
  const [page, setPage] = useState(() => (skipIntro ? Math.max(0, total - 1) : riffleFrom));
  const [turn, setTurn] = useState(null);
  // The chosen page opens out of its half of the spread to the whole book, and
  // a swipe folds it back into the two-page spread.
  const [solo, setSolo] = useState(skipIntro);
  const [soloClosing, setSoloClosing] = useState(false);
  const [soloDismissed, setSoloDismissed] = useState(false);
  const timers = useRef([]);
  const gesture = useRef(null);
  const riffleRef = useRef(total > 1);

  const later = (fn, ms) => {
    const timer = setTimeout(fn, ms);
    timers.current.push(timer);
    return timer;
  };
  const clearTimers = () => {
    timers.current.forEach((timer) => clearTimeout(timer));
    timers.current = [];
  };



  useEffect(() => {
    const node = backRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setBackVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      setBackVisible(Boolean(entries[0]?.isIntersecting));
    }, { threshold: 0.5 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => {
    timers.current.forEach((timer) => clearTimeout(timer));
    timers.current = [];
  }, []);

  // Warm the next spreads so the back of a turning page is never blank.
  useEffect(() => {
    [page + 1, page + 2].forEach((step) => {
      const index = total ? step % total : 0;
      (leaves[index] || []).forEach(({ item }) => {
        const src = imgUrl(item.thumbnail_url || getWorldArtUrl(item.slug), 480);
        if (src) new Image().src = src;
      });
    });
  }, [page, leaves]);

  // The cast portraits warm up while the story page opens, so the story page
  // with the characters does not wait for six large images.
  useEffect(() => {
    (theme.roles || []).forEach((role) => {
      if (role?.avatar) new Image().src = imgUrl(role.avatar, 160);
    });
  }, [theme]);

  // Opening the book riffles through the last few spreads up to the chosen
  // story. The number of flips stays the same for any story in the index.
  useEffect(() => {
    if (skipIntro || total <= 1) {
      riffleRef.current = false;
      return undefined;
    }
    const from = riffleFrom;
    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // Reduced motion keeps the turn but cuts the pause between pages and the
    // wait before the first one, so the book still flips to the picked story.
    const turnMs = reduced ? STORY_REDUCED_FLIP_MS : STORY_FLIP_MS;
    const settleMs = reduced ? 0 : STORY_SETTLE_MS;
    const startMs = reduced ? 0 : STORY_RIFFLE_START_MS;
    let stopped = false;
    setPage(from);
    const step = (current, left) => {
      if (stopped) return;
      const to = (current + 1) % total;
      setTurn({ dir: 'next', from: current, to, ms: turnMs });
      later(() => {
        if (stopped) return;
        setPage(to);
        setTurn(null);
        if (left <= 1) {
          riffleRef.current = false;
          return;
        }
        later(() => step(to, left - 1), settleMs);
      }, turnMs);
    };
    later(() => step(from, STORY_RIFFLE_MAX), startMs);
    return () => {
      stopped = true;
      timers.current.forEach((timer) => clearTimeout(timer));
      timers.current = [];
    };
  }, [total]);

  // The chosen page settles into the whole book once its spread is still.
  useEffect(() => {
    // A wrapping riffle passes the last spread before it stops, so the page
    // opens out only after the flips are over.
    if (riffleRef.current || turn || solo || soloDismissed || page !== total - 1) return undefined;
    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => setSolo(true), reduced ? 0 : 240);
    return () => clearTimeout(timer);
  }, [page, total, turn, solo, soloDismissed]);

  const go = (next) => {
    if (turn || next < 0 || next >= total || next === page) return;
    riffleRef.current = false;
    if (solo) {
      setSolo(false);
      setSoloClosing(false);
    }
    setSoloDismissed(false);
    clearTimers();
    setTurn({ dir: next > page ? 'next' : 'prev', from: page, to: next, ms: STORY_TURN_MS });
    later(() => {
      setPage(next);
      setTurn(null);
    }, STORY_TURN_MS);
  };

  // A live story enters its room; otherwise the story page opens the world
  // detail where the chat starts.
  const enter = () => {
    // The story page is left behind here, so coming back to Home shows the
    // index again instead of restoring this book.
    sessionStorage.removeItem('rw_storySlug');
    if (liveRoom) onOpenRoom(liveRoom.id);
    else onOpen(theme.id);
  };

  const finishRiffle = () => {
    clearTimers();
    riffleRef.current = false;
    setTurn(null);
    setPage(total - 1);
  };

  const advance = () => {
    if (riffleRef.current) {
      finishRiffle();
      return;
    }
    if (turn || solo) return;
    if (page < total - 1) go(page + 1);
    else enter();
  };

  // Folding the chosen page back into the two-page spread.
  const collapseSolo = () => {
    if (!solo || soloClosing) return;
    setSoloClosing(true);
    setSoloDismissed(true);
    later(() => {
      setSolo(false);
      setSoloClosing(false);
    }, STORY_SOLO_OUT_MS);
  };

  const swipe = (direction) => {
    if (solo) {
      collapseSolo();
      return;
    }
    if (direction > 0) {
      if (page < total - 1) go(page + 1);
    } else if (page > 0) {
      go(page - 1);
    }
  };

  // A page turns on a swipe anywhere on the book section. A tap keeps its old
  // meaning: the open singe page enters, the spread advances.
  const gestureProps = {
    onPointerDown: (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      gesture.current = { x: event.clientX, y: event.clientY, at: Date.now() };
      if (!event.target.closest?.('button, a')) {
        try {
          event.currentTarget.setPointerCapture?.(event.pointerId);
        } catch {
          // Synthetic pointers have no active capture target.
        }
      }
    },
    onPointerUp: (event) => {
      const start = gesture.current;
      gesture.current = null;
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy)) {
        swipe(dx < 0 ? 1 : -1);
        return;
      }
      if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && Date.now() - start.at < 800) {
        if (event.target.closest?.('button, a')) return;
        if (solo) enter();
        else advance();
      }
    },
    onPointerCancel: () => { gesture.current = null; }
  };

  // A spread is the left page (the back of the previous leaf) and the right
  // page (the front of this leaf). A last leaf with a single story keeps its
  // front page on the right and leaves the left page blank, like a verso.
  const spreadAt = (index) => {
    const items = leaves[index] || [];
    const pair = items.length > 1;
    return { left: pair ? items[0] : null, right: pair ? items[1] : items[0] };
  };

  const renderPage = (entry, side) => {
    if (!entry) {
      return (
        <div className={`rw-book-page rw-book-page-${side} rw-book-page-blank`} aria-hidden="true">
          <span className="rw-book-page-frame" />
        </div>
      );
    }
    const { item, folio } = entry;
    const itemCopy = storyCopy(item.slug, appLanguage);
    const chosen = item.id === theme.id;
    const isLive = Boolean(liveRoom) && item.slug === theme.slug;
    const artSrc = imgUrl(item.thumbnail_url || getWorldArtUrl(item.slug), 480);
    return (
      <div className={`rw-book-page rw-book-page-${side}${chosen ? ' rw-book-page-chosen' : ''}`}>
        {/* A soft echo of the art fills the page around it, so the picture keeps
            its own shape instead of stretching to the page. */}
        <span
          className="rw-book-page-art-blur"
          style={{ backgroundImage: `url("${artSrc}")` }}
          aria-hidden="true"
        />
        <img
          src={artSrc}
          alt=""
          loading="lazy"
          onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
          className="rw-book-page-art"
        />
        <span className="rw-book-page-wash" aria-hidden="true" />
        <span className="rw-book-page-frame" aria-hidden="true" />
        {isLive ? (
          <span className="rw-book-live" title={t('events.live')}>
            <span className="rw-book-live-ping" aria-hidden="true" />
            <span className="rw-book-live-dot" aria-hidden="true" />
          </span>
        ) : null}
        {chosen ? <span className="rw-book-ribbon" aria-hidden="true" /> : null}
        <div className="rw-book-page-caption">
          <p className="rw-book-page-title">{itemCopy?.title || item.title}</p>
          {chosen ? (
            <p className="rw-book-page-stats">
              {Number(theme.run_count) > 0 ? (
                <span className="inline-flex items-center gap-1">
                  <Play className="h-3 w-3 text-fuchsia-300" aria-hidden="true" />
                  {bookText(appLanguage, 'runs')}
                  <b className="font-semibold tabular-nums text-slate-100">{formatNumber(Number(theme.run_count) || 0)}</b>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-fuchsia-200">
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  {bookText(appLanguage, 'newStory')}
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <Languages className="h-3 w-3 text-indigo-300" aria-hidden="true" />
                {bookText(appLanguage, 'versions')}
                <b className="font-semibold tabular-nums text-slate-100">{formatNumber(Number(theme.story_versions) || 1)}</b>
              </span>
            </p>
          ) : null}
        </div>
      </div>
    );
  };

  // Under the turning page: the turned page keeps its old left page while the
  // new right page is already revealed, so the fold never pops.
  const basePair = turn
    ? (turn.dir === 'next'
      ? { left: spreadAt(turn.from).left, right: spreadAt(turn.to).right }
      : spreadAt(turn.to))
    : spreadAt(page);
  const turningFront = turn
    ? (turn.dir === 'next' ? spreadAt(turn.from).right : spreadAt(turn.to).right)
    : null;
  const turningBack = turn
    ? (turn.dir === 'next' ? spreadAt(turn.to).left : spreadAt(turn.from).left)
    : null;

  return (
    <div className={`rw-book${closing ? ' rw-book-closing' : ''}`} ref={bookRef} {...gestureProps}>
      <div className="rw-book-bar">
        <button
          type="button"
          onClick={onClose}
          ref={backRef}
          className={`rw-book-index-sm${backVisible ? ' rw-book-index-attn' : ''}`}
        >
          <ArrowRight className="h-3.5 w-3.5 rotate-180" aria-hidden="true" />
          {bookText(appLanguage, 'index')}
        </button>
        {total > 1 ? <span className="rw-book-counter">{page + 1} / {total}</span> : null}
        <div className="flex items-center gap-1">
          {/* The open story page turns on a tap, but a visible button makes
              that ending clear without guessing. */}
          <button
            type="button"
            onClick={enter}
            className="rw-btn rw-btn-primary min-h-9 px-3.5 text-[12px]"
          >
            {liveRoom ? t('theme.enterLiveRoom') : t('theme.startFresh')}
          </button>
          {total > 1 ? (
            <>
              <button
                type="button"
                aria-label={t('worlds.prevAria')}
                disabled={page === 0 || Boolean(turn)}
                onClick={() => go(page - 1)}
                className="rw-btn rw-btn-quiet h-9 w-9 min-h-0 p-0 disabled:opacity-30"
              >
                <ArrowRight className="h-3.5 w-3.5 rotate-180" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={t('worlds.nextAria')}
                disabled={page === total - 1 || Boolean(turn)}
                onClick={() => go(page + 1)}
                className="rw-btn rw-btn-quiet h-9 w-9 min-h-0 p-0 disabled:opacity-30"
              >
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          ) : null}
        </div>
      </div>

      <div className="rw-book-deck">
        <span
          aria-hidden="true"
          className="rw-book-stack rw-book-stack-left"
          style={{ width: `${4 + Math.min(page, 6) * 1.6}px` }}
        />
        <span
          aria-hidden="true"
          className="rw-book-stack rw-book-stack-right"
          style={{ width: `${4 + Math.max(0, Math.min(total - 1 - page, 6)) * 1.6}px` }}
        />
        <div className="rw-book-pages">
          <div
            role="button"
            tabIndex={0}
            aria-label={page < total - 1 ? bookText(appLanguage, 'turn') : (liveRoom ? t('rooms.previewBtn') : t('worlds.exploreStory'))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); advance(); }
              if (e.key === 'ArrowRight') { e.preventDefault(); go(page + 1); }
              if (e.key === 'ArrowLeft') { e.preventDefault(); go(page - 1); }
            }}
            className="rw-book-spread"
          >
            {renderPage(basePair.left, 'left')}
            {renderPage(basePair.right, 'right')}
          </div>

          {turn ? (
            <div
              aria-hidden="true"
              className={`rw-book-leaf rw-book-leaf-${turn.dir}`}
              style={{ animationDuration: `${turn.ms}ms` }}
            >
              <div className="rw-book-leaf-face rw-book-leaf-front">
                {renderPage(turningFront, 'right')}
                <span className="rw-book-leaf-shade" style={{ animationDuration: `${turn.ms}ms` }} />
              </div>
              <div className="rw-book-leaf-face rw-book-leaf-back">
                {turningBack ? renderPage(turningBack, 'left') : null}
                <span className="rw-book-leaf-shade" style={{ animationDuration: `${turn.ms}ms` }} />
              </div>
            </div>
          ) : null}

          {solo ? (
            <div
              role="button"
              tabIndex={0}
              aria-label={liveRoom ? t('rooms.previewBtn') : t('worlds.exploreStory')}
              className={`rw-book-solo${soloClosing ? ' rw-book-solo-out' : ''}`}
              style={{ animationDuration: `${soloClosing ? STORY_SOLO_OUT_MS : STORY_SOLO_MS}ms` }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); enter(); }
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); collapseSolo(); }
              }}
            >
              {renderPage(spreadAt(page).right, 'solo')}
            </div>
          ) : null}

          <span className="rw-book-gutter" aria-hidden="true" />
        </div>
      </div>

      {page < total - 1 ? <p className="rw-book-hint">{bookText(appLanguage, 'turn')}</p> : null}
    </div>
  );
}

// Phones get a slider in place of the book: one story per slide, and a swipe to
// the left brings the next one. The 3D page fold is hard to read on a small
// screen and needs a long animation.
function StorySlider({ stories, startIndex, theme, liveSlugs, liveRoom, onOpen, onOpenRoom, onClose, closing = false }) {
  const { t, appLanguage, formatNumber } = useI18n();
  const [index, setIndex] = useState(startIndex);
  // The swipe line shows on the first slide only, so it never becomes wallpaper.
  const [hintOn, setHintOn] = useState(true);
  const gesture = useRef(null);
  const total = stories.length;

  useEffect(() => {
    if (!hintOn) return undefined;
    const timer = setTimeout(() => setHintOn(false), 4200);
    return () => clearTimeout(timer);
  }, [hintOn]);

  // Warm the slides before the finger arrives, so a swipe never lands on an
  // empty page. The two slides on each side come first; the rest of the story
  // art follows after a short pause, so the slide on screen wins the network.
  useEffect(() => {
    const urls = stories
      .map((item) => imgUrl(item.thumbnail_url || getWorldArtUrl(item.slug), 480))
      .filter(Boolean);
    [index - 2, index - 1, index, index + 1, index + 2]
      .map((slot) => urls[slot])
      .filter(Boolean)
      .forEach((src) => { new Image().src = src; });
    // Cast portraits of the open story warm up too, so the character page is
    // ready when the reader taps through.
    const roles = theme?.roles || stories[index]?.roles || [];
    roles.forEach((role) => {
      if (role?.avatar) new Image().src = imgUrl(role.avatar, 160);
    });
    const timer = setTimeout(() => {
      urls.forEach((src) => { new Image().src = src; });
    }, 700);
    return () => clearTimeout(timer);
  }, [index, stories, theme]);
  const slideTo = (next) => {
    if (next < 0 || next >= total) return;
    setHintOn(false);
    setIndex(next);
  };
  const enter = (item) => {
    if (!item) return;
    sessionStorage.removeItem('rw_storySlug');
    if (liveRoom && theme && item.slug === theme.slug) onOpenRoom(liveRoom.id);
    else onOpen(item.id);
  };
  // A slide of the story that is on air joins its room instead of opening it.
  const liveSlide = Boolean(liveRoom) && Boolean(theme) && stories[index]?.slug === theme?.slug;
  const gestureProps = {
    onPointerDown: (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      gesture.current = { x: event.clientX, y: event.clientY, at: Date.now() };
      if (!event.target.closest?.('button, a')) {
        try {
          event.currentTarget.setPointerCapture?.(event.pointerId);
        } catch {
          // Synthetic pointers have no active capture target.
        }
      }
    },
    onPointerUp: (event) => {
      const start = gesture.current;
      gesture.current = null;
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy)) {
        slideTo(dx < 0 ? index + 1 : index - 1);
        return;
      }
      if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && Date.now() - start.at < 800) {
        if (event.target.closest?.('button, a')) return;
        if (event.target.closest?.('.rw-slider')) enter(stories[index]);
      }
    },
    onPointerCancel: () => { gesture.current = null; }
  };

  return (
    <div className={`rw-book rw-slider-book${closing ? ' rw-book-closing' : ''}`} {...gestureProps}>
      {/* Leaving the story is the quiet way out; the arrows on the paper move it. */}
      <div className="rw-book-bar">
        <button type="button" onClick={onClose} className="rw-book-index-sm">
          <ArrowRight className="h-3.5 w-3.5 rotate-180" aria-hidden="true" />
          {bookText(appLanguage, 'index')}
        </button>
        <span className="rw-book-counter">{t('home.storyCounter', { a: index + 1, b: total })}</span>
        <button
          type="button"
          onClick={() => enter(stories[index])}
          className="rw-btn rw-btn-primary hidden min-h-9 px-3 text-[12px] sm:inline-flex"
        >
          {liveSlide ? t('theme.enterLiveRoom') : t('theme.startFresh')}
        </button>
      </div>
      <div className="rw-book-progress" aria-hidden="true">
        <span style={{ width: `${((index + 1) / total) * 100}%` }} />
      </div>

      <div
        className="rw-slider"
        role="group"
        aria-label={bookText(appLanguage, 'swipe')}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') { e.preventDefault(); slideTo(index + 1); }
          if (e.key === 'ArrowLeft') { e.preventDefault(); slideTo(index - 1); }
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); enter(stories[index]); }
        }}
      >
        <div className="rw-slider-track" style={{ transform: `translateX(-${index * 100}%)` }}>
          {stories.map((item, i) => {
            const copy = storyCopy(item.slug, appLanguage);
            const chosen = Boolean(theme) && item.slug === theme.slug;
            return (
              <div key={item.id} className="rw-slide" aria-hidden={i !== index}>
                <div className={`rw-book-page rw-book-page-solo${chosen ? ' rw-book-page-chosen' : ''}`}>
                  {/* A wide story art leaves empty bands on a tall phone card; a
                      soft echo of the art fills them instead of flat black. */}
                  <span
                    className="rw-book-page-art-blur"
                    style={{ backgroundImage: `url("${imgUrl(item.thumbnail_url || getWorldArtUrl(item.slug), 480)}")` }}
                    aria-hidden="true"
                  />
                  <img
                    src={imgUrl(item.thumbnail_url || getWorldArtUrl(item.slug), 480)}
                    alt=""
                    loading={Math.abs(i - index) <= 2 ? 'eager' : 'lazy'}
                    decoding="async"
                    onError={(e) => {
                      // A story with its own authored art has no file under
                      // /worlds, so a failed load falls back to the shared art.
                      const img = e.currentTarget;
                      const shared = getWorldArtUrl(item.slug);
                      if (img.getAttribute('src') !== shared && !shared.includes('fallback.svg')) {
                        img.src = shared;
                        return;
                      }
                      img.style.visibility = 'hidden';
                    }}
                    className="rw-book-page-art"
                  />
                  <span className="rw-book-page-wash" aria-hidden="true" />
                  <span className="rw-book-page-frame" aria-hidden="true" />
                  {liveSlugs?.has(item.slug) ? (
                    <span className="rw-book-live" title={t('events.live')} aria-hidden="true">
                      <span className="rw-book-live-ping" aria-hidden="true" />
                      <span className="rw-book-live-dot" aria-hidden="true" />
                    </span>
                  ) : null}
                  {chosen ? <span className="rw-book-ribbon" aria-hidden="true" /> : null}
                  <div className="rw-book-page-caption">
                    <p className="rw-book-page-title">{copy?.title || item.title}</p>
                    {chosen ? (
                      <p className="rw-book-page-stats">
                        {Number(theme.run_count) > 0 ? (
                          <span className="inline-flex items-center gap-1">
                            <Play className="h-3 w-3 text-fuchsia-300" aria-hidden="true" />
                            {bookText(appLanguage, 'runs')}
                            <b className="font-semibold tabular-nums text-slate-100">{formatNumber(Number(theme.run_count) || 0)}</b>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-fuchsia-200">
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                            {bookText(appLanguage, 'newStory')}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Languages className="h-3 w-3 text-indigo-300" aria-hidden="true" />
                          {bookText(appLanguage, 'versions')}
                          <b className="font-semibold tabular-nums text-slate-100">{formatNumber(Number(theme.story_versions) || 1)}</b>
                        </span>
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          aria-label={t('worlds.prevAria')}
          disabled={index === 0}
          onClick={() => slideTo(index - 1)}
          className="rw-slide-nav rw-slide-nav-left"
        >
          <ArrowRight className="h-4 w-4 rotate-180" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={t('worlds.nextAria')}
          disabled={index === total - 1}
          onClick={() => slideTo(index + 1)}
          className="rw-slide-nav rw-slide-nav-right"
        >
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* A phone reader never had a visible way in: the art itself was the button. */}
      <button
        type="button"
        onClick={() => enter(stories[index])}
        className="rw-btn rw-btn-primary mt-3 min-h-12 w-full gap-2 text-[14px] sm:hidden"
      >
        <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
        {liveSlide ? t('theme.enterLiveRoom') : t('theme.startFresh')}
      </button>

      {hintOn ? <p className="rw-book-hint">{bookText(appLanguage, 'swipe')}</p> : null}
    </div>
  );
}

// The home page gives phones the slider, so it watches the same breakpoint the
// styles use.
const NARROW_QUERY = '(max-width: 1023px)';

function useIsNarrow() {
  const [narrow, setNarrow] = useState(() => (
    typeof window === 'undefined' ? false : window.matchMedia(NARROW_QUERY).matches
  ));
  useEffect(() => {
    const media = window.matchMedia(NARROW_QUERY);
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return narrow;
}

export function HomeView({
  currentUser = null,
  onOpenRooms,
  rooms = [],
  discussionRooms = [],
  themes = [],
  onOpenRoom,
  onOpenStudio,
  onNotice,
  onExploreAll,
  onOpenWorld,
  onOpenSafety,
  onOpenLegal = () => {},
  onOpenHowItWorks,
  homeNonce = 0,
  loading = false,
  loadFailed = false,
  onRetryLoad = () => {}
}) {
  const { t, appLanguage } = useI18n();
  const [worldQuery] = useState('');
  const [worldFilter, setWorldFilter] = useState('All');
  const [worldLanguage, setWorldLanguage] = useState(ALL_LANGUAGES);
  const [heroIndex, setHeroIndex] = useState(0);
  const [allWorldGenres, setAllWorldGenres] = useState(false);
  const [storyPageIndex, setStoryPageIndex] = useState(null);
  // The row picked in the index stays marked until its pages have turned.
  const [indexSelected, setIndexSelected] = useState(null);
  const [pendingStorySlug, setPendingStorySlug] = useState(() => sessionStorage.getItem('rw_storySlug'));
  // A book restored after a refresh opens already turned, with no page riffle.
  const [restoredBook, setRestoredBook] = useState(false);
  const [closingBook, setClosingBook] = useState(false);
  const [indexOpening, setIndexOpening] = useState(false);
  // The live list opens under the hero from the live button.
  const [liveOpen, setLiveOpen] = useState(false);
  // A full room opens the room-full message; each tap restarts its timer.
  const [fullNoticeAt, setFullNoticeAt] = useState(0);
  const prevHomeNonceRef = useRef(homeNonce);
  const isNarrow = useIsNarrow();

  const indexCardRef = useRef(null);

  const heroSlides = useMemo(() => {
    // The hero is wide on desktop and phone-sized on a phone, so the phone gets
    // the 720 copy and the desktop the 960 copy instead of the 860 KB JPEG.
    const heroWidth = isNarrow ? 720 : 960;
    const arts = themes.map((th) => th.slug).filter(Boolean).slice(0, 3)
      .map((slug) => imgUrl(getHeroArtUrl(slug), heroWidth));
    return arts.length ? arts : [imgUrl(getHeroArtUrl(rooms[0]?.theme?.slug || 'midnight-train'), heroWidth)];
  }, [themes, rooms]);
  // The hero art keeps moving on its own; picking a dot restarts the clock.
  useEffect(() => {
    if (heroSlides.length < 2) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const id = window.setTimeout(() => {
      setHeroIndex((current) => (current + 1) % heroSlides.length);
    }, HERO_SLIDE_MS);
    return () => window.clearTimeout(id);
  }, [heroIndex, heroSlides.length]);

  const goLive = () => (onOpenRooms || onExploreAll)();

  const worldCategories = useMemo(() => {
    const seen = new Set();
    for (const theme of themes) {
      seen.add(genreLabel(theme.genre || 'general', appLanguage));
    }
    return ['All', ...seen];
  }, [themes, appLanguage]);
  const worldLanguages = useMemo(() => availableLanguages(themes, (theme) => theme.language_code), [themes]);

  // Each genre chip carries its story count, so an empty genre is visible
  // before the tap instead of after it.
  const worldGenreCounts = useMemo(() => {
    const counts = {};
    for (const theme of themes) {
      const label = genreLabel(theme.genre || 'general', appLanguage);
      counts[label] = (counts[label] || 0) + 1;
    }
    counts.All = themes.length;
    return counts;
  }, [themes, appLanguage]);

  // Active stories the signed-in user is currently involved in (as master or
  // cast participant). Shown as a minimal green-dot strip at the very top.
  const involvedStories = useMemo(() => {
    if (!currentUser?.id) return [];
    const uid = Number(currentUser.id);
    const seen = new Set();
    const out = [];
    for (const room of rooms || []) {
      if (room.status && room.status !== 'live') continue;
      const isMaster = Number(room.master_user_id ?? room.master?.id) === uid;
      const isParticipant = Array.isArray(room.seats) && room.seats.some((s) => Number(s.user_id) === uid);
      if (!isMaster && !isParticipant) continue;
      if (seen.has(room.id)) continue;
      seen.add(room.id);
      const name = String(room.story_title || room.title || room.theme?.title || '').trim();
      if (!name) continue;
      out.push({ id: room.id, name, code: room.code });
    }
    return out;
  }, [rooms, currentUser]);

  const filteredThemes = useMemo(() => {
    const query = worldQuery.trim().toLowerCase();
    return filterWorlds(themes, { category: 'All', language: worldLanguage }).filter((theme) => {
      if (worldFilter !== 'All' && genreLabel(theme.genre || 'general', appLanguage) !== worldFilter) return false;
      if (!query) return true;
      // Search matches the reader's language first, then the authored record.
      const copy = storyCopy(theme.slug, appLanguage);
      const localized = `${copy?.title || ''} ${copy?.tagline || ''}`.toLowerCase();
      if (localized.includes(query)) return true;
      return filterWorlds([theme], { query: worldQuery, category: 'All', language: worldLanguage }).length > 0;
    });
  }, [themes, worldFilter, worldQuery, worldLanguage, appLanguage]);

  useEffect(() => {
    if (storyPageIndex !== null && (storyPageIndex < 0 || storyPageIndex >= filteredThemes.length)) {
      setStoryPageIndex(null);
      setIndexSelected(null);
      sessionStorage.removeItem('rw_storySlug');
      setPendingStorySlug(null);
    }
  }, [filteredThemes, storyPageIndex]);

  // Restore an open story book after a hard refresh.
  useEffect(() => {
    if (pendingStorySlug && storyPageIndex === null && filteredThemes.length > 0) {
      const idx = filteredThemes.findIndex((t) => String(t.slug || t.id) === String(pendingStorySlug));
      if (idx >= 0) {
        setRestoredBook(true);
        setStoryPageIndex(idx);
      }
      else { sessionStorage.removeItem('rw_storySlug'); }
      setPendingStorySlug(null);
    }
  }, [pendingStorySlug, storyPageIndex, filteredThemes]);

  // Clicking the brand/icon on the top bar resets the home page (closes any
  // open story book) even when already on home.
  useEffect(() => {
    if (homeNonce === prevHomeNonceRef.current) return;
    prevHomeNonceRef.current = homeNonce;
    setStoryPageIndex(null);
    setIndexSelected(null);
    setPendingStorySlug(null);
    sessionStorage.removeItem('rw_storySlug');
  }, [homeNonce]);

  // Stories with a room on air get a green dot in the index.
  const liveSlugs = useMemo(
    () => new Set(rooms.map((room) => room.theme?.slug).filter(Boolean)),
    [rooms]
  );
  const liveRoomForPage = storyPageIndex === null
    ? null
    : rooms.find((room) => room.theme?.slug === filteredThemes[storyPageIndex]?.slug) || null;

  // The same two stand-in rooms show on the Live Rooms page too.
  const defaultLiveRooms = useSampleLiveRooms();
  const liveRoomCount = defaultLiveRooms.length + rooms.length;
  // The live light turns green as soon as one real room has a free seat.
  const anyFreeLiveRoom = rooms.some((room) => !isRoomFull(room));

  // Opening the live list moves the page down a small step, so both live
  // rooms show without a manual scroll.
  useEffect(() => {
    if (!liveOpen) return undefined;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const frame = window.requestAnimationFrame(() => {
      window.scrollBy({ top: 96, behavior: reduced ? 'auto' : 'smooth' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [liveOpen]);

  // The room-full message goes away on its own after a short pause.
  useEffect(() => {
    if (!fullNoticeAt) return undefined;
    const timer = setTimeout(() => setFullNoticeAt(0), 6000);
    return () => clearTimeout(timer);
  }, [fullNoticeAt]);

  const openLiveRoom = (room, full) => {
    if (full) {
      setFullNoticeAt((value) => value + 1);
      return;
    }
    onOpenRoom(room.id);
  };

  const isWorldFiltered = Boolean(worldQuery.trim()) || worldFilter !== 'All' || worldLanguage !== ALL_LANGUAGES;

  const clearWorldFilters = () => {
    setWorldQuery('');
    setWorldFilter('All');
    setWorldLanguage(ALL_LANGUAGES);
  };

  // A story clicked in the index opens its book at once. The old folded-card
  // delay looked like a dead tap when timers or animation frames were slow.
  const pickStory = (idx) => {
    setIndexSelected(idx);
    openStory(idx);
  };

  // A live card opens the same story book; a story outside the current index
  // list goes straight to its live room.
  const openLive = (entry) => {
    if (entry.index >= 0) pickStory(entry.index);
    else onOpenRoom(entry.roomId);
  };

  const openStory = (idx) => {
    const chosen = filteredThemes[idx];
    if (!chosen) return;
    setRestoredBook(false);
    const slug = chosen.slug || chosen.id;
    if (slug != null) sessionStorage.setItem('rw_storySlug', String(slug));
    setStoryPageIndex(idx);
    window.requestAnimationFrame(() => scrollPastChrome(indexCardRef.current));
  };

  // Closing the book zooms the book out, then zooms the index back in.
  const finishClose = () => {
    setRestoredBook(false);
    setStoryPageIndex(null);
    setIndexSelected(null);
    sessionStorage.removeItem('rw_storySlug');
    setPendingStorySlug(null);
    setIndexOpening(true);
    window.requestAnimationFrame(() => scrollPastChrome(indexCardRef.current));
    window.setTimeout(() => setIndexOpening(false), BOOK_CLOSE_MS + 120);
  };
  const closeBook = () => {
    if (closingBook) return;
    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      finishClose();
      return;
    }
    setClosingBook(true);
    window.setTimeout(() => {
      setClosingBook(false);
      finishClose();
    }, BOOK_CLOSE_MS);
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl">
      {/* ── Hero · phone ─────────────────────────────────────── */}
      <section className="lg:hidden">
        <div className="rw-hero-phone relative aspect-[3/2] overflow-hidden rounded-[1.4rem] border border-white/[0.1] shadow-[0_30px_80px_-52px_rgba(0,0,0,0.95)]">
          {/* Phones get the same art zoomed from the bottom, so the empty ceiling
              of the frame never sits above the headline as a blank band. */}
          <HeroArt slides={heroSlides} index={heroIndex} imgClassName="origin-bottom scale-[1.34]" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(192,38,211,0.35),_transparent_55%)]" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#08060d] via-[#08060d]/80 to-[#08060d]/10" />

          {/* Live rooms toggle sits alone at the top right, so it never covers
              the headline. */}
          <button
            type="button"
            onClick={() => setLiveOpen((value) => !value)}
            aria-expanded={liveOpen}
            aria-label={t('liveNow.storyRooms')}
            className="rw-live-flash absolute right-3 top-3 z-10 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-black/45 px-2.5 py-1.5 text-[10.5px] font-semibold leading-none text-slate-100 backdrop-blur-md transition after:absolute after:-inset-2 after:content-[''] hover:border-rose-300/40 hover:text-ivory"
          >
            <span className="relative flex h-2 w-2" aria-hidden="true">
              {anyFreeLiveRoom ? (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/70" />
              ) : null}
              <span className={`relative inline-flex h-2 w-2 rounded-full ${anyFreeLiveRoom ? 'bg-emerald-400' : 'bg-rose-400'}`} />
            </span>
            {t('liveNow.storyRooms')}
            <span className="tabular-nums">{liveRoomCount}</span>
            <ArrowRight className={`h-3 w-3 transition ${liveOpen ? 'rotate-90' : ''}`} aria-hidden="true" />
          </button>

          <div className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-md px-4 pb-3.5">
            <h1 className="rw-display text-balance text-[2.35rem] font-semibold leading-[0.95] tracking-[-0.02em] text-ivory">
              <span className="rw-display-italic block py-[0.16em] -my-[0.16em] bg-gradient-to-r from-fuchsia-200 via-fuchsia-300 to-indigo-200 bg-clip-text text-transparent">
                {t('hero.title2')}
              </span>
            </h1>

            {/* A phone reader gets the one-line explanation too; without it the
                screen opens on two buttons and a title. */}
            <p className="mt-2 max-w-sm text-[13.5px] leading-snug text-slate-300">
              {t('hero.desc')}
            </p>

          </div>
        </div>
      </section>

      {/* ── Hero · desktop ───────────────────────────────────── */}
      <section className="relative hidden overflow-hidden rounded-[2rem] border border-white/[0.08] bg-[#0b0814] lg:block">
        <div className="grid min-h-[460px] grid-cols-[1.02fr_0.98fr]">
          <div className="relative z-10 flex flex-col justify-center p-10 xl:p-14">
            <span className="inline-flex w-fit items-center gap-2 rounded-full border border-rose-300/40 bg-rose-600/20 px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-rose-50 backdrop-blur-md">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-300" aria-hidden="true" />
              {t('hero.badge')}
            </span>

            <h1 className="rw-display mt-6 text-balance text-[clamp(3rem,4.4vw,4.3rem)] text-ivory">
              <span className="rw-display-italic block py-[0.16em] -my-[0.16em] bg-gradient-to-r from-fuchsia-200 via-fuchsia-300 to-indigo-200 bg-clip-text text-transparent">
                {t('hero.title2')}
              </span>
            </h1>

            <p className="mt-5 max-w-md text-[17px] leading-snug text-slate-200">
              {t('hero.desc')}
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-4">
              <button type="button" onClick={onExploreAll} className="rw-btn rw-btn-primary h-12 px-6 text-[14px]">
                <Compass className="h-4 w-4" aria-hidden="true" />
                {t('hero.exploreWorlds')}
              </button>
              <button
                type="button"
                onClick={() => setLiveOpen((value) => !value)}
                aria-expanded={liveOpen}
                className="rw-live-flash inline-flex items-center gap-2 text-[13px] font-semibold text-slate-300 transition hover:text-ivory"
              >
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  {anyFreeLiveRoom ? (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/70" />
                  ) : null}
                  <span className={`relative inline-flex h-2 w-2 rounded-full ${anyFreeLiveRoom ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                </span>
                {t('liveNow.storyRooms')}
                <span className="tabular-nums">{liveRoomCount}</span>
                <ArrowRight className={`h-3.5 w-3.5 transition ${liveOpen ? 'rotate-90' : ''}`} aria-hidden="true" />
              </button>
            </div>

          </div>

          <div className="relative">
            <HeroArt slides={heroSlides} index={heroIndex} />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0b0814] via-[#0b0814]/45 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0b0814]/70 via-transparent to-transparent" />
          </div>
        </div>
      </section>

      {/* ── Live rooms list: two stand-in rooms plus every real live room */}
      {liveOpen ? (
        <section className="mt-4 grid gap-2 sm:grid-cols-2" aria-label={t('liveNow.storyRooms')}>
          {defaultLiveRooms.map((room) => (
            <LiveRoomRow
              key={room.id}
              room={room}
              isSample
              appLanguage={appLanguage}
              onOpen={openLiveRoom}
            />
          ))}
          {rooms.map((room) => (
            <LiveRoomRow
              key={`live-${room.id}`}
              room={room}
              appLanguage={appLanguage}
              onOpen={openLiveRoom}
            />
          ))}
        </section>
      ) : null}

      {/* ── 01 Worlds ────────────────────────────────────────── */}
      <section id="story-worlds" className="rw-section-rule scroll-mt-24 pb-6 pt-6 lg:py-14">
        <div className="space-y-5">

          {/* Phones change the mood inside the chat, so this extra filter line
              is desktop only. */}
          <div className="hidden lg:block">
            <ChipRow>
              <CategoryChips
                categories={worldCategories}
                active={worldFilter}
                onSelect={setWorldFilter}
                expanded={allWorldGenres}
                onToggle={() => setAllWorldGenres((value) => !value)}
              />
            </ChipRow>
          </div>


          {loading && filteredThemes.length === 0 ? (
            <div role="status" className="rw-card-inset p-4">
              <span className="sr-only">{t('home.loadingStories')}</span>
              <div className="mx-auto aspect-[3/4] w-full max-w-[320px] animate-pulse rounded-[1.2rem] bg-white/[0.06]" />
              <div className="mx-auto mt-3 h-3 w-40 animate-pulse rounded-full bg-white/[0.06]" />
            </div>
          ) : filteredThemes.length === 0 ? (
            <div className="rw-card-inset px-6 py-10 text-center text-sm text-slate-300">
              {isWorldFiltered ? t('worlds.noMatch') : (loadFailed ? t('worlds.loadFailed') : t('worlds.empty'))}
              {isWorldFiltered ? (
                <button
                  type="button"
                  onClick={clearWorldFilters}
                  className="rw-btn rw-btn-quiet mx-auto mt-4 min-h-10 px-4 text-xs"
                >
                  {t('explore.clear')}
                </button>
              ) : (loadFailed ? (
                <button
                  type="button"
                  onClick={onRetryLoad}
                  className="rw-btn rw-btn-quiet mx-auto mt-4 min-h-10 px-4 text-xs"
                >
                  {t('common.retry')}
                </button>
              ) : null)}
            </div>
          ) : (
            <div className={`overflow-hidden${indexOpening ? ' rw-index-opening' : ''}`} ref={indexCardRef}>
              {storyPageIndex === null ? (
                <IndexBook
                  themes={filteredThemes}
                  liveSlugs={liveSlugs}
                  appLanguage={appLanguage}
                  selected={indexSelected}
                  onPick={pickStory}
                />
              ) : isNarrow ? (
                <StorySlider
                  key={`slider-${filteredThemes[storyPageIndex]?.slug}-${appLanguage}`}
                  stories={filteredThemes}
                  startIndex={storyPageIndex}
                  theme={filteredThemes[storyPageIndex]}
                  liveSlugs={liveSlugs}
                  liveRoom={liveRoomForPage}
                  onOpen={onOpenWorld}
                  onOpenRoom={onOpenRoom}
                  onClose={closeBook}
                  closing={closingBook}
                />
              ) : (
                <StoryBook
                  key={`${filteredThemes[storyPageIndex]?.slug}-${appLanguage}`}
                  theme={filteredThemes[storyPageIndex]}
                  covers={filteredThemes.slice(0, storyPageIndex + 1)}
                  liveRoom={liveRoomForPage}
                  onOpen={onOpenWorld}
                  onOpenRoom={onOpenRoom}
                  onClose={closeBook}
                  /* The index already folds its pages away on the way here, so
                     the old riffle must not turn a second set of pages.
                     Restoring after a refresh skips the turn the same way. */
                  skipIntro={restoredBook || !isNarrow}
                  closing={closingBook}
                />
              )}
            </div>
          )}
        </div>
      </section>

      {/* ── 02 Host CTA ─────────────────────────────────────── */}
      <section className="rw-section-rule scroll-mt-24 pb-6 pt-6 lg:py-12">
        <div className="rw-panel flex flex-col items-start justify-between gap-5 p-5 sm:flex-row sm:items-center sm:p-8">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/25" aria-hidden="true">
              <Banknote className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="rw-display text-[clamp(1.35rem,2.6vw,2rem)] text-ivory">{t('landing.hostTitle')}</h2>
              <p className="mt-1 text-[12px] font-medium leading-snug text-emerald-200/90 sm:text-[13px]">{t('landing.hostEarn')}</p>
            </div>
          </div>
          <button type="button" onClick={onOpenStudio} className="rw-btn rw-btn-quiet min-h-12 w-full shrink-0 px-6 text-[14px] sm:w-auto">
            <Plus className="h-4 w-4 text-emerald-300" aria-hidden="true" />
            {t('landing.hostCta')}
          </button>
        </div>
      </section>

      {/* ── 03 How it works ─────────────────────────────────── */}
      <section id="how" className="rw-section-rule scroll-mt-24 pb-8 pt-6 lg:py-14">
        <div className="space-y-4">
          <SectionHeading
            index="03"
            eyebrow={t('section.how')}
            title={t('landing.howStepsHeading')}
            action={
              onOpenHowItWorks ? (
                <button type="button" onClick={onOpenHowItWorks} className="rw-btn rw-btn-quiet min-h-9 px-3 text-xs">
                  {t('landing.howLearnMore')}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null
            }
          />

          {/* One picture per step: the world, the character, the shared story. */}
          <ol className="grid gap-3 sm:grid-cols-3 sm:gap-4">
            {HOW_STEPS.map((step, stepIndex) => (
              <li key={step.id} className="rw-card rw-how-step">
                <div className="rw-how-step-art">
                  <img
                    src={imgUrl(step.image, 480)}
                    alt=""
                    loading="lazy"
                    onError={(event) => { event.currentTarget.style.display = 'none'; }}
                  />
                  <span className="rw-how-step-shade" aria-hidden="true" />
                  <span className="rw-how-step-num">{String(stepIndex + 1).padStart(2, '0')}</span>
                </div>
                <div className="min-w-0 flex-1 px-3 py-3 sm:px-4 sm:pb-4 sm:pt-3">
                  <h3 className="rw-display text-[1.05rem] leading-tight text-ivory sm:text-[1.3rem]">{t(step.titleKey)}</h3>
                  <p className="mt-1 text-[12.5px] leading-snug text-slate-300 sm:mt-1.5 sm:text-[13px]">{t(step.copyKey)}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* A full room says so in the middle of the screen, offers a new room,
          and goes away on its own. */}
      {fullNoticeAt ? (
        <RoomFullNotice onClose={() => setFullNoticeAt(0)} onOpenStudio={onOpenStudio} />
      ) : null}

      {/* ── Footer ──────────────────────────────────────────── */}
      <footer className="space-y-7 border-t border-line/60 pb-4 pt-8">
        <div className="grid grid-cols-2 gap-x-6 gap-y-7 lg:grid-cols-[1.5fr_1fr_1fr]">
          <div className="col-span-2 lg:col-span-1">
            <div className="rw-brand-name rw-display text-xl text-ivory">{t('app.name')}</div>
            <p className="mt-2 max-w-xs text-[13.5px] leading-relaxed text-slate-400">{t('footer.disclaimer')}</p>
          </div>

          <div>
            <p className="rw-label">{t('footer.product')}</p>
            <ul className="mt-2 space-y-1 text-[14px] text-slate-300">
              <li><button type="button" onClick={onExploreAll} className="inline-flex min-h-9 items-center text-left transition hover:text-white">{t('nav.storyWorlds')}</button></li>
              <li><button type="button" onClick={goLive} className="inline-flex min-h-9 items-center text-left transition hover:text-white">{t('nav.liveRooms')}</button></li>
              <li><a href="#how" className="inline-flex min-h-9 items-center transition hover:text-white">{t('nav.howItWorks')}</a></li>
            </ul>
          </div>

          <div>
            <p className="rw-label">{t('footer.safetyHelp')}</p>
            <ul className="mt-2 space-y-1.5 text-[14px] text-slate-300">
              <li><button type="button" onClick={onOpenSafety} className="inline-flex min-h-9 items-center text-left transition hover:text-white">{t('footer.safetyGuidelines')}</button></li>
              <li><button type="button" onClick={() => onOpenLegal('privacy')} className="inline-flex min-h-9 items-center text-left transition hover:text-white">{t('footer.privacy')}</button></li>
              <li><button type="button" onClick={() => onOpenLegal('terms')} className="inline-flex min-h-9 items-center text-left transition hover:text-white">{t('footer.terms')}</button></li>
            </ul>
          </div>
        </div>

        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-slate-300">
          <span>{t('trust.nonExplicit')}</span>
          <span aria-hidden="true">·</span>
          <span>{t('trust.moderated')}</span>
          <span aria-hidden="true">·</span>
          <span>{t('trust.reportBlock')}</span>
        </p>

        <p className="mt-6 text-[11px] uppercase tracking-[0.18em] text-slate-500">
          © {new Date().getFullYear()} {t('app.name')}
        </p>
      </footer>
    </div>
  );
}
