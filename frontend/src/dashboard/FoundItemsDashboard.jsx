import { useCallback, useEffect, useRef, useState } from "react";
import "./dashboard.css";
import {Icon} from '../Icons.jsx';

const PAGE_SIZE = 6;
const REFRESH_MS = 10000;
const UNKNOWN = "모르겠음";
const CATEGORY_OPTIONS = ["스마트폰", "이어폰", "지갑", "기타"];
const categoryIcon = {'':'grid','스마트폰':'phone','이어폰':'buds','지갑':'wallet','기타':'box'};
const sampleTitles = {
  '8aaedeae606d4ac1910d117f1cbd9f1f.jpg':'흰둥이 키링이 달린 가방',
  '1e69692b431f4edb95c9a2bb2331faf3.jpg':'키링이 달린 갤럭시 버즈',
  'c8935945504e4a6691dab666d6ca0d5c.jpg':'흰색 에어팟 케이스',
  '4a438146416744e0abb5f58c53304258.jpg':'보라색 갤럭시 버즈',
  'c771ef4fe1734309b578d7c79ec873b4.jpg':'검정 애플 워치',
  'f6716203ecfa4c448f974932eaa3eaee.jpg':'흰색 야구공',
  'd92c421e89084ce48ca1b06e6dd9f135.jpeg':'토끼 그림 이어폰 케이스',
};

const FIELD_LABELS = {
  brand: "브랜드",
  device_model: "기종",
  color: "색상",
  has_case: "케이스",
  has_card_wallet: "카드지갑 부착",
  earphone_components: "구성",
  has_cover: "보호커버",
  wallet_type: "종류",
  material: "소재",
  wallet_closure: "여밈 방식",
};

const STATUS_LABELS = {
  analyzing: "AI 분석 중",
  analysis_failed: "분석 실패",
};

function known(value) {
  return value !== null && value !== undefined && value !== "" && value !== UNKNOWN;
}

function itemTitle(item) {
  const sample = sampleTitles[item.image_url?.split('/').pop()];
  if (sample) return sample;
  const v = item.form_values || {};
  if (!CATEGORY_OPTIONS.slice(0, 3).includes(item.category) && item.description?.trim()) {
    const text = item.description.trim().split(/[.\n]/)[0];
    return text.length > 24 ? `${text.slice(0, 24)}…` : text;
  }
  const parts =
    item.category === "스마트폰"
      ? [v.brand, v.device_model]
      : item.category === "이어폰"
        ? [v.brand, "이어폰", v.earphone_components]
        : item.category === "지갑"
          ? [v.color, v.wallet_type]
          : [v.color, item.category];
  const title = parts.filter(known).join(" ");
  return title || item.category || "품목 미확인";
}

function traitChips(item) {
  const v = item.form_values || {};
  return Object.keys(FIELD_LABELS)
    .filter((key) => key !== "device_model" && known(v[key]))
    .slice(0, 3)
    .map((key) =>
      v[key] === "있음" || v[key] === "없음" ? `${FIELD_LABELS[key]} ${v[key]}` : v[key],
    );
}

// 서버 시각은 시간대 없는 캠퍼스 현지 시각이라 Date로 바꾸지 않고 그대로 읽는다.
function formatDateTime(value) {
  if (!value) return null;
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) return String(value);
  const [, y, mo, d, h, mi] = m;
  const date = new Intl.DateTimeFormat('ko-KR',{year:'numeric',month:'long',day:'numeric', timeZone:'UTC'}).format(new Date(Date.UTC(+y,+mo-1,+d)));
  return h ? `${date} ${h}:${mi}` : date;
}

function formatClock(date) {
  return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

function detailMessage(body, fallback) {
  const detail = body && body.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail[0] && detail[0].msg) return detail[0].msg;
  return fallback;
}

async function fetchJson(url, signal) {
  const response = await fetch(url, { signal });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(detailMessage(body, `목록을 불러오지 못했어요 (${response.status})`));
  }
  return body;
}

function ItemPhoto({ src, alt, className }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  if (!src || broken) {
    return (
      <div className={`fyd-photo-missing ${className || ""}`} role="img" aria-label="사진 없음">
        <span>사진 없음</span>
      </div>
    );
  }
  return (
    <img className={className} src={src} alt={alt} width="640" height="400" loading="lazy" onError={() => setBroken(true)} />
  );
}

function FoundTag({ item }) {
  const foundAt = formatDateTime(item.occurred_at);
  return (
    <div className="fyd-tag">
      <p className="fyd-tag-place"><Icon name="pin" size={15}/>{item.location?.trim().replace('(', ' (') || "장소 미입력"}</p>
      <p className="fyd-tag-time"><Icon name="clock" size={15}/>{foundAt || "습득 시각 미입력"}</p>
    </div>
  );
}

function ItemCard({ item, assetUrl, onOpen, isNew }) {
  const status = STATUS_LABELS[item.status];
  return (
    <li data-fyd-item={item.id}>
      <button type="button" className="fyd-card" onClick={() => onOpen(item.id)}>
        <div className="fyd-card-photo">
          <ItemPhoto src={assetUrl(item.image_url)} alt="" />
          <span className="picture-category">{item.category || '품목 미확인'}</span>
          {status && <span className={`fyd-status fyd-status-${item.status}`}>{status}</span>}
          {isNew && <span className="fyd-new">방금 등록</span>}
        </div>
        <div className="fyd-card-body">
          <span className="fyd-card-title">{itemTitle(item)}</span>
          <FoundTag item={item} />
        </div>
      </button>
    </li>
  );
}

function ItemDetail({ itemId, apiUrl, assetUrl, onBack }) {
  const [state, setState] = useState({ loading: true, error: null, item: null });
  const [photoIndex, setPhotoIndex] = useState(0);
  const backRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true, error: null, item: null });
    setPhotoIndex(0);
    fetchJson(apiUrl(`/items/${itemId}`), controller.signal)
      .then((item) => setState({ loading: false, error: null, item }))
      .catch((error) => {
        if (error.name === "AbortError") return;
        setState({ loading: false, error: error.message || "물품 정보를 불러오지 못했어요.", item: null });
      });
    return () => controller.abort();
  }, [apiUrl, itemId]);

  useEffect(() => {
    backRef.current?.focus();
  }, []);

  const { loading, error, item } = state;
  const photos = item
    ? (item.images?.length
        ? [...item.images].sort((a, b) => a.position - b.position).map((img) => img.image_url)
        : [item.image_url]
      ).filter(Boolean)
    : [];
  const values = item?.form_values || {};
  const fieldKeys = Object.keys(FIELD_LABELS).filter((key) => key in values);
  const foundAt = item && formatDateTime(item.occurred_at);
  const createdAt = item && formatDateTime(item.created_at);

  return (
    <div className="fyd-detail">
      <button ref={backRef} type="button" className="fyd-back" onClick={onBack}>
        ← 목록으로
      </button>

      {loading && <p className="fyd-note" role="status">물품 정보를 불러오는 중이에요…</p>}
      {error && (
        <p className="fyd-note fyd-note-error" role="alert">
          {error}
        </p>
      )}

      {item && (
        <article className="fyd-detail-grid">
          <div className="fyd-gallery">
            <ItemPhoto
              className="fyd-gallery-main"
              src={assetUrl(photos[photoIndex])}
              alt={`${itemTitle(item)} 사진 ${photoIndex + 1}`}
            />
            {photos.length > 1 && (
              <ul className="fyd-thumbs" aria-label="사진 목록">
                {photos.map((url, index) => (
                  <li key={url}>
                    <button
                      type="button"
                      className={index === photoIndex ? "is-active" : ""}
                      aria-label={index === 0 ? "대표 사진" : `보완 사진 ${index}`}
                      aria-pressed={index === photoIndex}
                      onClick={() => setPhotoIndex(index)}
                    >
                      <ItemPhoto src={assetUrl(url)} alt="" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="fyd-gallery-caption">
              {photoIndex === 0 ? "대표 사진" : `보완 사진 ${photoIndex}`} ({photoIndex + 1}/
              {Math.max(photos.length, 1)})
            </p>
          </div>

          <div className="fyd-detail-info">
            <span className="fyd-category">{item.category || "품목 미확인"}</span>
            <h2 className="fyd-detail-title">{itemTitle(item)}</h2>
            {STATUS_LABELS[item.status] && (
              <p className={`fyd-status-line fyd-status-${item.status}`}>{STATUS_LABELS[item.status]}</p>
            )}
            {item.description && <p className="fyd-description">{item.description}</p>}

            <div className="fyd-detail-tag">
              <FoundTag item={item} />
            </div>

            {fieldKeys.length > 0 && (
              <dl className="fyd-fields">
                {fieldKeys.map((key) => (
                  <div key={key}>
                    <dt>{FIELD_LABELS[key]}</dt>
                    <dd className={known(values[key]) ? "" : "is-unknown"}>
                      {known(values[key]) ? values[key] : "미확인"}
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            <dl className="fyd-dates">
              <div>
                <dt>습득 시각</dt>
                <dd>{foundAt || "미입력"}</dd>
              </div>
              <div>
                <dt>등록 시각</dt>
                <dd>{createdAt || "미입력"}</dd>
              </div>
            </dl>
            <p className="fyd-hint">내 물건인지는 사진과 특징을 보고 직접 판단해 주세요.</p>
          </div>
        </article>
      )}
    </div>
  );
}

function readBoardState() {
  const q = new URLSearchParams(location.search);
  return {category:CATEGORY_OPTIONS.includes(q.get('category'))?q.get('category'):'', location:q.get('location')||'', page: Math.max(1,parseInt(q.get('page'))||1), sort:q.get('sort')==='oldest'?'oldest':'newest'};
}
export default function FoundItemsDashboard({ apiUrl, assetUrl, refreshInterval = REFRESH_MS }) {
  const [filters, setFilters] = useState(readBoardState);
  const [list, setList] = useState({ loading: true, error: null, data: null });
  const [locations, setLocations] = useState([]);
  const [openId, setOpenId] = useState(()=>Number(new URLSearchParams(location.search).get('item')) || null);
  useEffect(()=>{const sync=()=>{setFilters(readBoardState());setOpenId(Number(new URLSearchParams(location.search).get('item'))||null)};window.addEventListener('popstate',sync);return ()=>window.removeEventListener('popstate',sync)},[]);
  function writeUrl(next, item) {
    const u=new URL(location.href);
    Object.entries({...next, item}).forEach(([key,value])=>{if(value && !(key==='page'&&value===1) && !(key==='sort'&&value==='newest')) u.searchParams.set(key,value);else u.searchParams.delete(key)});
    if(u.href!==location.href) history.pushState(null,'',u);
  }
  const [reloadKey, setReloadKey] = useState(0);
  const [tick, setTick] = useState(0);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [newIds, setNewIds] = useState(() => new Set());
  const listTopRef = useRef(null);
  const lastOpenedRef = useRef(null);
  const requestSeq = useRef(0);
  const silentNext = useRef(false);
  const seenIds = useRef(null);

  const refreshSilently = useCallback(() => {
    silentNext.current = true;
    setTick((t) => t + 1);
  }, []);

  // 실시간 현황: 목록 화면이 보일 때만 주기적으로 다시 불러온다.
  useEffect(() => {
    if (!refreshInterval || openId !== null) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refreshSilently();
    }, refreshInterval);
    const onVisible = () => document.visibilityState === "visible" && refreshSilently();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshInterval, openId, refreshSilently]);

  useEffect(() => {
    const controller = new AbortController();
    fetchJson(apiUrl("/items/locations?item_type=found"), controller.signal)
      .then((body) => setLocations(Array.isArray(body?.locations) ? body.locations : []))
      .catch((error) => error.name !== "AbortError" && setLocations((prev) => prev));
    return () => controller.abort();
  }, [apiUrl, tick]);

  useEffect(() => {
    const controller = new AbortController();
    const seq = ++requestSeq.current;
    const silent = silentNext.current;
    silentNext.current = false;
    const params = new URLSearchParams({
      item_type: "found",
      sort: filters.sort,
      page: String(filters.page),
      page_size: String(PAGE_SIZE),
    });
    if (filters.category) params.set("category", filters.category);
    if (filters.location) params.set("location", filters.location);

    if (!silent) setList((prev) => ({ loading: true, error: null, data: prev.data }));
    fetchJson(apiUrl(`/items?${params}`), controller.signal)
      .then((data) => {
        if (seq !== requestSeq.current) return;
        const ids = (Array.isArray(data?.items) ? data.items : []).map((item) => item.id);
        if (!seenIds.current) seenIds.current = new Set();
        if (silent) {
          const fresh = ids.filter((id) => !seenIds.current.has(id));
          if (fresh.length) setNewIds((prev) => new Set([...prev, ...fresh]));
        }
        ids.forEach((id) => seenIds.current.add(id));
        setList({ loading: false, error: null, data });
        setUpdatedAt(new Date());
      })
      .catch((error) => {
        if (error.name === "AbortError" || seq !== requestSeq.current) return;
        // 자동 갱신이 한 번 실패해도 보이던 목록은 그대로 둔다.
        if (silent) return;
        setList({ loading: false, error: error.message || "목록을 불러오지 못했어요.", data: null });
      });
    return () => controller.abort();
  }, [apiUrl, filters, reloadKey, tick]);

  const applyFilters = next => {writeUrl(next,null);setFilters(next)};
  const changeFilter = (key, value) => applyFilters({ ...filters, [key]:value, page:1 });

  const goToPage = (page) => {
    applyFilters({ ...filters, page });
    listTopRef.current?.scrollIntoView({ block: "start" });
  };

  const openItem = (id) => {
    lastOpenedRef.current = id;
    setOpenId(id);
    writeUrl(filters,id);
    listTopRef.current?.scrollIntoView({ block: "start" });
  };

  const closeItem = () => {
    setOpenId(null);
    writeUrl(filters,null);
    refreshSilently();
    requestAnimationFrame(() => {
      document.querySelector(`[data-fyd-item="${lastOpenedRef.current}"] .fyd-card`)?.focus();
    });
  };

  const data = list.data;
  const items = Array.isArray(data?.items) ? data.items : [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(data?.total_pages ?? 1, 1);
  const hasFilter = Boolean(filters.category || filters.location);

  return (
    <section className="fyd" aria-labelledby="fyd-heading" ref={listTopRef}>
      <header className="fyd-head">
        <div>
          <h2 id="fyd-heading">습득물 게시판 {data && <span className="board-total">{total.toLocaleString('ko-KR')}건</span>}</h2>
          <p className="fyd-sub">
            주인을 기다리는 물건을 사진과 습득 장소로 확인해 보세요.
          </p>
        </div>
        {refreshInterval > 0 && (
          <p className="fyd-live" aria-live="off" title={updatedAt ? `최근 갱신 ${formatClock(updatedAt)}` : undefined}>
            <span className="fyd-live-dot" aria-hidden="true" />
            자동 업데이트
          </p>
        )}
      </header>

      {openId !== null ? (
        <ItemDetail itemId={openId} apiUrl={apiUrl} assetUrl={assetUrl} onBack={closeItem} />
      ) : (
        <>
          <div className="fyd-filters">
            <div className="fyd-segment" role="group" aria-label="품목">
              {["", ...CATEGORY_OPTIONS].map((category) => (
                <button
                  key={category || "all"}
                  type="button"
                  aria-pressed={filters.category === category}
                  className={filters.category === category ? "is-active" : ""}
                  onClick={() => changeFilter("category", category)}
                >
                  <Icon name={categoryIcon[category]} size={16}/>{category || "전체"}
                </button>
              ))}
            </div>
            <label className="fyd-select">
              <Icon name="pin" size={16}/><span className="sr-only">습득 장소</span>
              <select name="location" value={filters.location} onChange={(e) => changeFilter("location", e.target.value)}>
                <option value="">모든 장소</option>
                {locations.map(({ location, count }) => (
                  <option key={location} value={location}>
                    {location} ({count})
                  </option>
                ))}
              </select>
              <Icon name="chevron" size={14}/>
            </label>
            <label className="fyd-select sort-select"><Icon name="sort" size={16}/><span className="sr-only">정렬 순서</span><select name="sort" value={filters.sort} onChange={e=>changeFilter('sort',e.target.value)}><option value="newest">최신 등록순</option><option value="oldest">오래된 순</option></select><Icon name="chevron" size={14}/></label>
            {hasFilter && (
              <button
                type="button"
                className="fyd-reset"
                 onClick={() => applyFilters({ category: "", location: "", page: 1, sort:filters.sort })}
              >
                필터 해제
              </button>
            )}
          </div>

          {list.error ? (
            <div className="fyd-note fyd-note-error" role="alert">
              <p>{list.error}</p>
              <button type="button" className="fyd-retry" onClick={() => setReloadKey((k) => k + 1)}>
                다시 불러오기
              </button>
            </div>
          ) : !data && list.loading ? (
            <p className="fyd-note" role="status">
              습득물 목록을 불러오는 중이에요…
            </p>
          ) : items.length === 0 ? (
            <div className="fyd-note">
              <p>{hasFilter ? "이 조건에 맞는 습득물이 없어요." : "아직 등록된 습득물이 없어요."}</p>
              {hasFilter && <p className="fyd-note-sub">품목이나 장소를 바꿔 보세요.</p>}
            </div>
          ) : (
            <ul className={`fyd-grid ${list.loading ? "is-loading" : ""}`} aria-busy={list.loading}>
              {items.map((item) => (
                <ItemCard key={item.id} item={item} isNew={newIds.has(item.id)} assetUrl={assetUrl} onOpen={openItem} />
              ))}
            </ul>
          )}

          {data && !list.error && total > 0 && (
            <nav className="fyd-pager" aria-label="페이지">
              <button
                type="button"
                disabled={filters.page <= 1 || list.loading}
                onClick={() => goToPage(filters.page - 1)}
              >
                이전
              </button>
              <span>
                {data.page ?? filters.page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={!data.has_next || list.loading}
                onClick={() => goToPage(filters.page + 1)}
              >
                다음
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
