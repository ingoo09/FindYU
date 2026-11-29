import FoundItemsDashboard from './FoundItemsDashboard.jsx';
import CampusMap from './CampusMap.jsx';
import {Icon} from '../Icons.jsx';
import './dashboard.css';

export default function FindYUHome({apiUrl, assetUrl}) {
  return <div className="home-page">
    <section className="welcome" aria-labelledby="welcome-title">
      <div className="welcome-copy">
        <h1 id="welcome-title">캠퍼스 분실물,<br/>여기서 찾아요.</h1>
        <p>잃어버린 물건을 찾거나, 주운 물건을 등록해 주세요.</p>
        <div className="welcome-actions">
          <a className="action-search" href="?view=search"><Icon name="search"/>분실물 찾기</a>
          <a className="action-register" href="?view=register"><Icon name="plus"/>습득물 등록</a>
        </div>
      </div>
      <div className="welcome-art"><CampusMap/></div>
    </section>
    <FoundItemsDashboard apiUrl={apiUrl} assetUrl={assetUrl}/>
  </div>;
}
