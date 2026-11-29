import FoundItemsDashboard from "./FoundItemsDashboard.jsx";
import "./dashboard.css";
// 캠퍼스 느낌을 주는 그림이다. 실제 건물 위치를 나타내지 않는다.
import campusMinimap from "./assets/campus-minimap.svg";

const NAV_ITEMS = [
  { key: "home", label: "홈" },
  { key: "lost", label: "분실자" },
  { key: "found", label: "습득자" },
];

const ROLES = [
  {
    key: "lost",
    who: "분실자",
    title: "물건을 잃어버렸어요",
    body: "사진이나 설명으로 비슷한 습득물을 찾아 드려요.",
    action: "분실물 찾기",
  },
  {
    key: "found",
    who: "습득자",
    title: "물건을 주웠어요",
    body: "사진 2장만 올리면 AI가 특징을 먼저 채워 드려요.",
    action: "습득물 등록",
  },
];

function scrollToTop() {
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
}

// 맨 위 메뉴. current는 지금 화면("home" | "lost" | "found").
// App.jsx가 검색·등록 화면에서도 같은 메뉴를 쓸 수 있게 따로 내보낸다.
export function FindYUTopNav({ current = "home", onHome, onSearch, onRegister }) {
  const handlers = { home: onHome || scrollToTop, lost: onSearch, found: onRegister };

  return (
    <nav className="fyh-topnav" aria-label="주요 메뉴">
      <div className="fyh-topnav-inner">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`fyh-topnav-link ${current === item.key ? "is-active" : ""}`}
            aria-current={current === item.key ? "page" : undefined}
            onClick={() => handlers[item.key]?.()}
          >
            {item.label}
          </button>
        ))}
      </div>
    </nav>
  );
}

// 홈 화면: 맨 위 메뉴, 제목과 캠퍼스 미니맵, 분실자·습득자 입구, 실시간 분실물 현황.
// onSearch·onRegister는 App.jsx가 검색·등록 화면으로 전환하는 함수를 넘긴다. onHome은 선택.
export default function FindYUHome({ apiUrl, assetUrl, onHome, onSearch, onRegister }) {
  const handlers = { lost: onSearch, found: onRegister };

  return (
    <div className="fyh">
      <FindYUTopNav current="home" onHome={onHome} onSearch={onSearch} onRegister={onRegister} />

      <header className="fyh-hero">
        <div>
          <h1 className="fyh-title">
            Find<span className="fyh-title-accent">YU</span>
          </h1>
          <p className="fyh-lead">영남대 캠퍼스에서 잃어버린 물건과 주운 물건을 이어 드려요.</p>
        </div>
        <img className="fyh-minimap" src={campusMinimap} alt="" aria-hidden="true" width="247" height="155" />
      </header>

      <nav className="fyh-roles" aria-label="이용 방법 선택">
        {ROLES.map((role) => (
          <button
            key={role.key}
            type="button"
            className={`fyh-role fyh-role-${role.key}`}
            onClick={() => handlers[role.key]?.()}
          >
            <span className="fyh-role-who">{role.who}</span>
            <span className="fyh-role-title">{role.title}</span>
            <span className="fyh-role-body">{role.body}</span>
            <span className="fyh-role-action">{role.action}</span>
          </button>
        ))}
      </nav>

      <FoundItemsDashboard apiUrl={apiUrl} assetUrl={assetUrl} />
    </div>
  );
}
