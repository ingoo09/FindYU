import FoundItemsDashboard from "./FoundItemsDashboard.jsx";
import "./dashboard.css";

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

// 홈 화면: 제목, 분실자·습득자 입구, 실시간 분실물 현황.
// onSearch·onRegister는 App.jsx가 검색·등록 화면으로 전환하는 함수를 넘긴다.
export default function FindYUHome({ apiUrl, assetUrl, onSearch, onRegister }) {
  const handlers = { lost: onSearch, found: onRegister };

  return (
    <div className="fyh">
      <header className="fyh-hero">
        <h1 className="fyh-title">FindYU</h1>
        <p className="fyh-lead">영남대 캠퍼스에서 잃어버린 물건과 주운 물건을 이어 드려요.</p>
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
