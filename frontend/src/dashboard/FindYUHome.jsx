import FoundItemsDashboard from "./FoundItemsDashboard.jsx";
import "./dashboard.css";
import campusPhoto from "./assets/yu-campus-autumn.jpg";
// 캠퍼스 느낌을 주는 그림이다. 실제 건물 위치를 나타내지 않는다.
import campusMinimap from "./assets/campus-minimap.svg";

// 위키미디어 공용 사진(CC BY-SA 3.0). 화면 비율에 맞게 잘라 크기를 줄였다. 출처 표시를 지우지 않는다.
const CAMPUS_PHOTO_SOURCE = "https://commons.wikimedia.org/wiki/File:Yeungnam_University_Campus_in_Autumn.jpg";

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
        <div>
          <h1 className="fyh-title">
            Find<span className="fyh-title-accent">YU</span>
          </h1>
          <p className="fyh-lead">영남대 캠퍼스에서 잃어버린 물건과 주운 물건을 이어 드려요.</p>
        </div>
        <figure className="fyh-campus">
          <div className="fyh-campus-frame">
            <img
              className="fyh-campus-photo"
              src={campusPhoto}
              alt="단풍이 든 영남대학교 캠퍼스 건물 앞"
              width="1200"
              height="750"
            />
            <img className="fyh-minimap" src={campusMinimap} alt="" aria-hidden="true" width="219" height="155" />
          </div>
          <figcaption>
            사진:{" "}
            <a href={CAMPUS_PHOTO_SOURCE} target="_blank" rel="noreferrer">
              Nuvan, CC BY-SA 3.0
            </a>
          </figcaption>
        </figure>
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
