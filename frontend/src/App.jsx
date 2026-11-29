import { useEffect, useMemo, useRef, useState } from "react";

import FindYUHome from "./dashboard/FindYUHome.jsx";
import {BrandMark, Icon} from './Icons.jsx';

// 배포 환경의 백엔드 주소와 개발 환경의 프록시를 모두 지원한다.
const API_BASE = (import.meta.env.VITE_API_BASE || "/api").trim().replace(/\/+$/, "");
const MAX_REGISTER_IMAGES = 5; // 백엔드 gemini_analyzer.MAX_IMAGES와 같게 유지
const BASE_REGISTER_IMAGES = 2; // 기본 사진 2장이 있어야 분석·등록. 나머지 3장은 보완 사진
// 시연용 사진: 심사위원이 직접 사진을 올리지 않아도 클릭 한 번으로 기본 사진 2장을 담는다 (frontend/public/demo-samples/)
const DEMO_SAMPLES = [
  { key: "phone", label: "휴대폰", files: ["phone_1.jpg", "phone_2.jpg"] },
  { key: "earbuds", label: "이어폰", files: ["earbuds_1.jpg", "earbuds_2.jpg"] },
  { key: "wallet", label: "지갑", files: ["wallet_1.jpg", "wallet_2.jpg"] },
];
// 분실물 찾기 시연용 사진: 시연 DB에 없는 다른 각도 사진 1장 + 품목을 함께 고른다
const SEARCH_SAMPLES = [
  { key: "phone", label: "휴대폰", category: "스마트폰", file: "search_phone.jpg" },
  { key: "earbuds", label: "이어폰", category: "이어폰", file: "search_earbuds.jpg" },
  { key: "wallet", label: "지갑", category: "지갑", file: "search_wallet.jpg" },
];

// 품목별 기본 촬영 각도 (공통 명세 3절). 키는 API 품목 값
const CAPTURE_GUIDE = {
  스마트폰: ["후면", "측면 버튼 쪽"],
  이어폰: ["케이스 정면", "이어버드를 케이스 옆에 놓거나 케이스를 연 모습"],
  지갑: ["바깥면", "카드·신분증을 빼고 펼친 면"],
};
const CAPTURE_PRIVACY_NOTE = "카드 번호, 잠금화면 알림, 신분증, 이어폰 뚜껑 안쪽 일련번호가 보이지 않게 찍어 주세요.";

function apiUrl(path) {
  return `${API_BASE}${path}`;
}

function assetUrl(path) {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;

  if (/^https?:\/\//i.test(API_BASE)) {
    return new URL(path, API_BASE).toString();
  }

  return path;
}

// FastAPI 오류 응답의 detail은 문자열이거나 [{msg, loc}] 배열이다
function detailText(data) {
  const detail = data?.detail;
  if (!detail) return "";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((entry) => (typeof entry === "string" ? entry : entry?.msg))
      .filter(Boolean)
      .join(" · ");
  }
  return "";
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function formatDateTime(value) {
  if (!value) return "미입력";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

function PhotoPicker({multiple, fileName, ...props}) {
  return <span className="photo-picker"><input {...props} type="file" multiple={multiple} accept="image/png,image/jpeg,image/webp"/><span className="picker-label"><Icon name="plus" size={16}/>사진 선택</span><span className="picker-name">{fileName || '선택한 사진 없음'}</span></span>;
}

function StatusPill({ status }) {
  const online = status === "online";
  return (
    <span className={`status-pill ${online ? "online" : ""}`}>
      <span className="status-dot" />
      {online ? "Backend 연결됨" : "Backend 확인 중"}
    </span>
  );
}

function appearanceText(item) {
  return [item.color, item.brand, item.device_model].filter(Boolean).join(" · ");
}

function unknownFilterLabels(item, labels) {
  // 체크한 항목 중 습득물 쪽 값을 몰라서 거르지 못한 항목
  return Object.entries(item.filter_check || {})
    .filter(([, result]) => result === "미확인")
    .map(([key]) => labels[key] || key);
}

// 검색 결과 카드. 순서는 API의 results 순서 그대로이며, 점수는 표시하지 않는다.
// rank: 화면에 보여줄 순위 (필터만 검색한 일반 목록이면 null)
function CandidateCard({ candidate, rank, labels = {}, onSelect }) {
  const image = assetUrl(candidate.image_url);
  const unknown = unknownFilterLabels(candidate, labels);
  const reasons = Array.isArray(candidate.match_reasons) ? candidate.match_reasons.filter(Boolean) : [];

  return (
    <button className="candidate-card" type="button" onClick={() => onSelect(candidate)}>
      <div className="candidate-image-wrap">
        {image ? (
          <img className="candidate-image" src={image} alt={candidate.category || "습득물"} />
        ) : (
          <div className="image-placeholder">사진 없음</div>
        )}
        {rank ? <span className="rank-badge">{rank}위</span> : null}
      </div>
      <div className="candidate-body">
        <strong>{candidate.category || "분류 미지정"}</strong>
        <span>{appearanceText(candidate) || "외형 정보 없음"}</span>
        <span>{candidate.location || "장소 미입력"}</span>
        <span>습득 {formatDateTime(candidate.occurred_at)}</span>
        {reasons.length ? (
          <ul className="match-reasons" aria-label="비교 근거">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : null}
        {unknown.length ? <span className="filter-unknown">확인 필요: {unknown.join(", ")}</span> : null}
      </div>
    </button>
  );
}

function MatchDashboard({ candidate, rank, labels = {}, onClose }) {
  if (!candidate) return null;

  const image = assetUrl(candidate.image_url);
  const reasons = Array.isArray(candidate.match_reasons) ? candidate.match_reasons.filter(Boolean) : [];
  const unknown = unknownFilterLabels(candidate, labels);
  const extraImages = (candidate.images || [])
    .filter((entry) => entry?.image_url && entry.image_url !== candidate.image_url)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

  return (
    <section className="dashboard-panel" aria-label="후보 상세">
      <div className="section-title-row">
        <div>
          <span className="eyebrow">{rank ? `${rank}위 후보` : "후보 상세"}</span>
          <h2>후보 상세 비교</h2>
        </div>
        <button className="ghost-button" type="button" onClick={onClose}>
          닫기
        </button>
      </div>

      <div className="dashboard-grid">
        <div className="dashboard-item-card">
          {image ? (
            <img src={image} alt={candidate.category || "후보 물품"} />
          ) : (
            <div className="image-placeholder large">사진 없음</div>
          )}
          <div>
            <span className="eyebrow">습득물 #{candidate.id}</span>
            <h3>{candidate.category || "분류 미지정"}</h3>
            <p>{candidate.description || "등록된 설명이 없습니다."}</p>
          </div>
        </div>

        <div className="reason-summary">
          <span className="eyebrow">비교 근거</span>
          {reasons.length ? (
            <ul>
              {reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          ) : (
            <p>AI가 따로 적은 근거가 없습니다. 사진과 항목을 직접 비교해 주세요.</p>
          )}
          {unknown.length ? <p className="reason-unknown">습득물 쪽 정보가 없어 거르지 못한 항목: {unknown.join(", ")}</p> : null}
          <p className="reason-note">
            AI는 후보의 순서와 근거만 제시합니다. 내 물건인지는 사진과 특징을 보고 직접 판단해 주세요.
          </p>
        </div>
      </div>

      {extraImages.length ? (
        <ul className="detail-thumbs" aria-label="추가 사진">
          {extraImages.map((entry) => (
            <li key={entry.image_url}>
              <img src={assetUrl(entry.image_url)} alt={`추가 사진 ${entry.position ?? ""}`} />
            </li>
          ))}
        </ul>
      ) : null}

      <div className="dashboard-meta">
        {Object.entries(candidate.form_values || {}).map(([key, value]) => (
          <div key={key}>
            <span>
              {labels[key] || key}
              {candidate.field_sources?.[key] === "human" ? " (직접 입력)" : ""}
            </span>
            <strong>{value}</strong>
          </div>
        ))}
        <div>
          <span>습득 장소</span>
          <strong>{candidate.location || "미입력"}</strong>
        </div>
        <div>
          <span>습득 시각</span>
          <strong>{formatDateTime(candidate.occurred_at)}</strong>
        </div>
        <div>
          <span>등록 시각</span>
          <strong>{formatDateTime(candidate.created_at)}</strong>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------
// 품목별 체크 폼 (GET /form-schema). 등록·검색 화면이 같은 항목을 쓴다.
// "모르겠음" = 답하지 않음 (등록: AI 값 사용 / 검색: 그 항목으로 거르지 않음)
// ---------------------------------------------------------
const UNKNOWN = "모르겠음";
const OTHER = "기타";

function useFormSchema() {
  const [schema, setSchema] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch(apiUrl("/form-schema"))
      .then((response) => {
        if (!response.ok) throw new Error("form-schema");
        return response.json();
      })
      .then((data) => {
        if (active) setSchema({ ...data, category_field: { ...data.category_field, options: data.categories } });
      })
      .catch(() => {
        if (active) setError("체크 항목을 불러오지 못했습니다. 백엔드 연결을 확인해주세요.");
      });
    return () => {
      active = false;
    };
  }, []);

  return [schema, error];
}

function fieldsFor(schema, category) {
  if (!schema || !category || category === UNKNOWN) return [];
  return schema.forms?.[category] || [];
}

function emptyAnswers(schema, category = UNKNOWN) {
  const answers = { category };
  fieldsFor(schema, category).forEach((field) => {
    answers[field.key] = UNKNOWN;
  });
  return answers;
}

function fieldLabelMap(schema) {
  const map = { category: "품목" };
  Object.values(schema?.forms || {}).forEach((fields) =>
    fields.forEach((field) => {
      map[field.key] = field.label;
    })
  );
  return map;
}

function ChipGroup({ label, options, value, aiValue, onSelect }) {
  return (
    <div className="chip-group" role="group" aria-label={label}>
      {options.map((option) => {
        const selected = value === option;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={selected}
            className={`chip ${selected ? "selected" : ""} ${option === UNKNOWN ? "unknown" : ""}`}
            onClick={() => onSelect(option)}
          >
            {option}
            {aiValue === option && option !== UNKNOWN ? <span className="chip-ai">AI</span> : null}
          </button>
        );
      })}
    </div>
  );
}

// fields: [{key, label, type, options, help}], ai: {key: {ai_value, needs_check, check_reasons, suggestions}}
function CheckFields({ fields, values, onChange, ai = {}, touched = {} }) {
  return (
    <div className="check-fields">
      {fields.map((field) => {
        const info = ai[field.key];
        const highlight = Boolean(info?.needs_check) && !touched[field.key];
        const value = values[field.key] ?? UNKNOWN;
        const hint = highlight && info.check_reasons?.length ? info.check_reasons.join(" · ") : field.help;

        return (
          <div key={field.key} className={`check-field ${highlight ? "needs-check" : ""}`}>
            <div className="check-field-head">
              <span className="field-label">{field.label}</span>
              {highlight ? <span className="check-badge">확인해주세요</span> : null}
              {touched[field.key] && info ? <span className="check-done">직접 선택</span> : null}
            </div>

            {field.type === "text" ? (
              <>
                <input
                  className="check-text"
                  aria-label={field.label} name={field.key} autoComplete="off"
                  value={value === UNKNOWN ? "" : value}
                  placeholder="모르면 비워 두세요…"
                  onChange={(event) => onChange(field.key, event.target.value.trim() ? event.target.value : UNKNOWN)}
                />
                <ChipGroup
                  label={`${field.label} 후보`}
                  options={[...new Set([...(info?.suggestions || []), UNKNOWN])]}
                  value={value}
                  aiValue={info?.ai_value}
                  onSelect={(option) => onChange(field.key, option)}
                />
              </>
            ) : (
              <ChipGroup
                label={field.label}
                options={field.options}
                value={value}
                aiValue={info?.ai_value}
                onSelect={(option) => onChange(field.key, option)}
              />
            )}

            {hint ? <span className="field-hint">{hint}</span> : null}
          </div>
        );
      })}
    </div>
  );
}

function RegisteredItemStatus({ item, labels, manual }) {
  if (item.status === "analyzing") {
    return (
      <div className="form-message success">
        습득물 #{item.id}을 등록했어요. 검색 준비를 마무리하고 있으니 이 화면을 나가도 괜찮아요.
      </div>
    );
  }

  if (item.status === "analysis_failed") {
    return (
      <div className="form-message error">
        습득물 #{item.id}은 등록되었지만 AI 자동 분석에 실패했습니다. 사진 검색은 그대로 가능합니다.
      </div>
    );
  }

  const filled = Object.entries(item.form_values || {}).filter(([, value]) => value && value !== UNKNOWN);

  return (
    <div className="form-message success">
      습득물 #{item.id} {manual ? "직접 입력으로 " : ""}등록 완료:{" "}
      {filled.map(([key, value]) => `${labels[key] || key} ${value}`).join(" · ") || "항목 정보 없음"}
    </div>
  );
}

function imagesKeyOf(images) {
  // 대표 사진만 바꾸는 것은 같은 사진 묶음으로 본다 (서버도 순서와 무관하게 비교)
  return images
    .map((item) => `${item.file.name}:${item.file.size}:${item.file.lastModified}`)
    .sort()
    .join("|");
}

// 품목을 바꿨을 때 이전 값이 새 품목의 선택지에 없으면 버린다 (서버 400 방지)
function validFor(field, value) {
  if (!value || value === UNKNOWN) return false;
  if (field.type === "text") return true;
  return (field.options || []).includes(value);
}

function CaptureGuide() {
  return (
    <section className="photo-guide" aria-labelledby="photo-guide-title">
      <h2 id="photo-guide-title"><Icon name="camera" size={18}/>품목별 촬영 가이드</h2>
      <ul>
        {Object.entries(CAPTURE_GUIDE).map(([name, [first, second]]) => (
          <li key={name}>
            <strong>{name}</strong>
            <div className="photo-guide-angles">
              <span>① {first}</span>
              <span>② {second}</span>
            </div>
          </li>
        ))}
      </ul>
      <p><strong className="guide-note-tag">참고사항</strong>{' '}기본 사진 2장은 꼭 필요하고, 다른 각도는 보완 사진으로 3장까지 더 올릴 수 있어요. {CAPTURE_PRIVACY_NOTE}</p>
    </section>
  );
}

function photoSlotLabel(index) {
  if (index === 0) return "대표";
  if (index < BASE_REGISTER_IMAGES) return `기본 ${index + 1}`;
  return "보완";
}

function RegisterSteps({ steps }) {
  return (
    <ol className="register-steps" aria-label="등록 단계">
      {steps.map((step, index) => (
        <li key={step.title} className={`register-step tone-${index + 1} ${step.done ? "done" : ""}`}>
          <span className="register-step-no">{step.done ? "완료" : `0${index + 1}`}</span>
          <strong>{step.title}</strong>
          <span>{step.body}</span>
        </li>
      ))}
    </ol>
  );
}

// 홈의 분실자·습득자 카드와 같은 모양의 화면 머리. tone: "lost"(남색) | "found"(노란 점선)
function RoleBanner({ tone, who, title, body, onHome }) {
  return (
    <header className={`role-banner role-banner-${tone}`}>
      <button className="role-banner-back" type="button" onClick={onHome}>
        ← 처음 화면
      </button>
      <span className="role-banner-who">{who}</span>
      <h1>{title}</h1>
      <p>{body}</p>
    </header>
  );
}

function RegisterView({ onGoSearch, onHome, isDemo }) {
  const [schema, schemaError] = useFormSchema();
  const schemaRef = useRef(null);
  schemaRef.current = schema;
  const [form, setForm] = useState({ description: "", location: "", occurredAt: "" });
  // 첫 번째 사진이 대표 사진(검색 기준). 앞의 2장이 기본 사진, 나머지는 보완 사진
  const [images, setImages] = useState([]); // [{ file, url }]
  const [answers, setAnswers] = useState({ category: OTHER });
  const [touched, setTouched] = useState({});
  const touchedRef = useRef({});
  const [analysis, setAnalysis] = useState({ status: "idle", data: null, imagesKey: "" });
  const [analysisRetry, setAnalysisRetry] = useState(0);
  // 분석 요청 번호. 사진이 바뀌거나 직접 등록을 고르면 올려서 늦게 온 응답을 버린다
  const analysisSeqRef = useRef(0);
  const analysisControllerRef = useRef(null);
  const [state, setState] = useState({ loading: false, message: "", error: false });
  const submittingRef = useRef(false);
  const [registered, setRegistered] = useState(null);
  const [fileInputKey, setFileInputKey] = useState(0);

  const imagesKey = useMemo(() => imagesKeyOf(images), [images]);
  const hasBaseImages = images.length >= BASE_REGISTER_IMAGES;
  const labels = useMemo(() => fieldLabelMap(schema), [schema]);
  const checkForm = analysis.status === "done" && analysis.imagesKey === imagesKey ? analysis.data.check_form : null;
  const aiCategory = checkForm?.category.ai_value;

  // AI 값은 현재 품목이 AI가 고른 품목일 때만 항목에 표시한다
  const aiInfo = useMemo(() => {
    if (!checkForm) return {};
    const info = { category: checkForm.category };
    if (answers.category === aiCategory) {
      checkForm.fields.forEach((field) => {
        info[field.key] = field;
      });
    }
    return info;
  }, [checkForm, aiCategory, answers.category]);

  function markTouched(key) {
    touchedRef.current = { ...touchedRef.current, [key]: true };
    setTouched(touchedRef.current);
  }

  function resetChecks() {
    touchedRef.current = {};
    setTouched({});
    setAnswers({ category: OTHER });
    setAnalysis({ status: "idle", data: null, imagesKey: "" });
  }

  function cancelAnalysis() {
    analysisSeqRef.current += 1;
    analysisControllerRef.current?.abort();
    analysisControllerRef.current = null;
  }

  // 기본 사진 2장이 모이면 잠시 뒤 AI 분석을 요청하고, 결과로 체크 폼을 미리 채운다 (사람이 고른 항목은 유지)
  useEffect(() => {
    cancelAnalysis();
    if (!hasBaseImages) {
      setAnalysis({ status: "idle", data: null, imagesKey: "" });
      return undefined;
    }

    const seq = analysisSeqRef.current;
    const controller = new AbortController();
    analysisControllerRef.current = controller;
    const requestKey = imagesKey;
    const files = images.map((item) => item.file);

    const timer = setTimeout(async () => {
      setAnalysis({ status: "loading", data: null, imagesKey: requestKey });
      const body = new FormData();
      body.append("image", files[0]);
      files.slice(1).forEach((file) => body.append("extra_images", file));

      try {
        const response = await fetch(apiUrl("/items/analyze"), {
          method: "POST",
          body,
          signal: controller.signal,
        });
        const data = await readJson(response);
        if (seq !== analysisSeqRef.current) return;
        if (!response.ok || !data?.check_form) {
          throw new Error(detailText(data) || "AI 분석에 실패했습니다.");
        }

        setAnalysis({ status: "done", data, imagesKey: requestKey });
        const result = data.check_form;
        setAnswers((current) => {
          const done = touchedRef.current;
          const suggested = result.category.ai_value;
          const category = done.category ? current.category : (!suggested || suggested === UNKNOWN ? OTHER : suggested);
          const next = { category };
          const aiFields = category === result.category.ai_value ? result.fields : [];
          fieldsFor(schemaRef.current, category).forEach((field) => {
            const ai = aiFields.find((item) => item.key === field.key);
            if (done[field.key] && validFor(field, current[field.key])) next[field.key] = current[field.key];
            else next[field.key] = ai?.ai_value ?? UNKNOWN;
          });
          return next;
        });
      } catch (error) {
        if (error.name === "AbortError" || seq !== analysisSeqRef.current) return;
        setAnalysis({ status: "error", data: null, imagesKey: requestKey, message: error.message });
      }
    }, 900);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // 사진 묶음이 바뀔 때만 다시 분석한다 (대표 사진 순서 변경은 제외)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imagesKey, hasBaseImages, analysisRetry]);

  // 등록 후 이 화면에 남아 있는 동안만 상태를 확인한다.
  useEffect(() => {
    if (!registered || registered.status !== "analyzing") return undefined;

    const timer = setTimeout(async () => {
      try {
        const response = await fetch(apiUrl(`/items/${registered.id}`));
        if (response.ok) setRegistered({ ...(await response.json()), manual: registered.manual });
      } catch {
        // 일시적인 네트워크 오류는 다음 확인 때 다시 시도
        setRegistered((current) => ({ ...current }));
      }
    }, 3000);

    return () => clearTimeout(timer);
  }, [registered]);

  function updateField(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function changeAnswer(key, value) {
    markTouched(key);
    if (key !== "category") {
      setAnswers((current) => ({ ...current, [key]: value }));
      return;
    }

    // 품목을 바꾸면 그 품목의 항목으로 바꾼다. 직접 고른 값 중 새 품목에도 유효한 것만 유지하고,
    // 이전 품목의 AI 값은 버린다 (AI 값은 AI가 고른 품목일 때만 채움)
    setAnswers((current) => {
      const next = { category: value };
      const aiFields = checkForm && value === aiCategory ? checkForm.fields : [];
      fieldsFor(schema, value).forEach((field) => {
        const ai = aiFields.find((item) => item.key === field.key);
        if (touchedRef.current[field.key] && validFor(field, current[field.key])) next[field.key] = current[field.key];
        else if (ai) next[field.key] = ai.ai_value ?? UNKNOWN;
        else next[field.key] = UNKNOWN;
      });
      return next;
    });
  }

  function addImages(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    const isDuplicate = (file) =>
      images.some((item) => item.file.name === file.name && item.file.size === file.size);
    const fresh = files.filter((file) => !isDuplicate(file));
    const room = MAX_REGISTER_IMAGES - images.length;
    const accepted = fresh.slice(0, Math.max(0, room));

    if (fresh.length > accepted.length) {
      setState({
        loading: false,
        message: `사진은 기본 ${BASE_REGISTER_IMAGES}장과 보완 ${MAX_REGISTER_IMAGES - BASE_REGISTER_IMAGES}장, 최대 ${MAX_REGISTER_IMAGES}장까지 올릴 수 있어요. ${fresh.length - accepted.length}장은 빼고 담았어요.`,
        error: true,
      });
    } else if (state.error) {
      setState({ loading: false, message: "", error: false });
    }

    setImages([...images, ...accepted.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
    // 같은 파일을 다시 고를 수 있도록 input 초기화
    setFileInputKey((key) => key + 1);
  }

  function removeImage(index) {
    setImages((current) => {
      URL.revokeObjectURL(current[index].url);
      return current.filter((_, i) => i !== index);
    });
  }

  function makePrimary(index) {
    setImages((current) => [current[index], ...current.filter((_, i) => i !== index)]);
  }

  // 시연용 사진 묶음을 불러와 지금 담긴 사진을 바꾼다 (분석은 사진이 바뀌면 자동으로 다시 실행)
  async function loadDemoSample(sample) {
    try {
      const files = await Promise.all(
        sample.files.map(async (name) => {
          const response = await fetch(`${import.meta.env.BASE_URL}demo-samples/${name}`);
          if (!response.ok) throw new Error(name);
          const blob = await response.blob();
          return new File([blob], `demo-${name}`, { type: blob.type || "image/jpeg", lastModified: 0 });
        })
      );
      images.forEach((item) => URL.revokeObjectURL(item.url));
      setImages(files.map((file) => ({ file, url: URL.createObjectURL(file) })));
      setState({ loading: false, message: "", error: false });
    } catch {
      setState({ loading: false, message: "시연용 사진을 불러오지 못했어요. 직접 사진을 골라 주세요.", error: true });
    }
  }

  function clearImages() {
    images.forEach((item) => URL.revokeObjectURL(item.url));
    setImages([]);
  }

  function buildFormAnswers(useAnalysis) {
    // AI 분석을 쓰는 경우: 사람이 직접 고른 항목만 보낸다 (나머지는 서버가 AI 값으로 채움)
    // AI 분석이 없는 경우: 선택된 값은 모두 사람이 고른 값이다
    const fields = fieldsFor(schema, answers.category);
    const result = {};
    if (!useAnalysis || touched.category || answers.category !== aiCategory) {
      result.category = answers.category;
    }
    fields.forEach((field) => {
      const value = answers[field.key];
      if (!validFor(field, value)) return;
      if (useAnalysis && !touched[field.key]) return;
      result[field.key] = value;
    });
    // 항목은 품목별로 다르므로, 품목을 AI에 맡기지 않는 경우 품목을 함께 보낸다
    if (!useAnalysis && Object.keys(result).length && !result.category) return {};
    // 사람이 고른 품목이 AI와 다르면 품목도 함께 보낸다
    if (useAnalysis && Object.keys(result).length && !result.category && answers.category !== UNKNOWN) {
      result.category = answers.category;
    }
    return result;
  }

  // mode: "auto" = 일반 등록 (분석 결과 재사용 또는 서버 분석), "manual" = 직접 입력 등록 (defer_analysis=true)
  async function submit(mode) {
    if (submittingRef.current) return;

    if (!hasBaseImages) {
      setState({
        loading: false,
        message: `기본 사진 ${BASE_REGISTER_IMAGES}장을 올려 주세요. 지금 ${images.length}장이에요.`,
        error: true,
      });
      document.querySelector('[name="foundPhotos"]')?.focus();
      return;
    }

    const useAnalysis = analysis.status === "done" && analysis.imagesKey === imagesKey;
    const manual = mode === "manual";

    // 직접 등록을 고르면 진행 중인 분석은 취소하고, 늦게 온 응답도 적용하지 않는다
    if (manual && !useAnalysis) {
      cancelAnalysis();
      if (analysis.status === "loading") setAnalysis({ status: "idle", data: null, imagesKey: "" });
    }

    const body = new FormData();
    body.append("item_type", "found");
    body.append("image", images[0].file);
    images.slice(1).forEach((item) => body.append("extra_images", item.file));
    if (useAnalysis) body.append("analysis_id", analysis.data.analysis_id);
    if (manual) body.append("defer_analysis", "true");

    const formAnswers = buildFormAnswers(useAnalysis);
    if (Object.keys(formAnswers).length) body.append("form_answers", JSON.stringify(formAnswers));
    if (form.description) body.append("description", form.description);
    if (form.location) body.append("location", form.location);
    if (form.occurredAt) body.append("occurred_at", form.occurredAt);

    submittingRef.current = true;
    setState({ loading: true, message: "", error: false });

    try {
      const response = await fetch(apiUrl("/items"), { method: "POST", body });
      const data = await readJson(response);

      if (!response.ok) {
        throw new Error(detailText(data) || "등록 중 오류가 발생했습니다. 사진과 입력값은 그대로 두었어요.");
      }
      if (!Number.isInteger(data?.id)) {
        throw new Error("등록 결과를 확인하지 못했습니다. 다시 시도해 주세요.");
      }

      setState({
        loading: false,
        message: manual
          ? `직접 입력한 값으로 습득물 #${data.id}을 등록했어요.`
          : `습득물 #${data.id} 등록이 완료되었습니다. 이 페이지를 나가셔도 됩니다.`,
        error: false,
      });
      setRegistered({ ...data, manual });
      setForm({ description: "", location: "", occurredAt: "" });
      clearImages();
      resetChecks();
      setFileInputKey((key) => key + 1);
    } catch (error) {
      const offline = error instanceof TypeError;
      setState({
        loading: false,
        message: offline ? "서버에 연결하지 못했어요. 사진과 입력값은 그대로 두었으니 다시 시도해 주세요." : error.message,
        error: true,
      });
    } finally {
      submittingRef.current = false;
    }
  }

  const categoryField = schema?.category_field;
  const formFields = fieldsFor(schema, answers.category);
  const needsCheckCount = Object.entries(aiInfo).filter(
    ([key, info]) => info?.needs_check && !touched[key]
  ).length;
  const analysisFailed = analysis.status === "error" && analysis.imagesKey === imagesKey;
  const baseCount = Math.min(images.length, BASE_REGISTER_IMAGES);
  const extraCount = Math.max(0, images.length - BASE_REGISTER_IMAGES);
  const steps = [
    {
      title: "사진 선택",
      body: `기본 사진 ${baseCount}/2장`,
      done: hasBaseImages,
    },
    {
      title: "특징 입력",
      body:
        touched.category || checkForm
          ? `${answers.category} 항목${form.location ? " · 장소 입력됨" : " · 장소는 선택"}`
          : "품목과 습득 장소",
      done: Boolean(touched.category || checkForm),
    },
    {
      title: "확인 후 등록",
      body: checkForm
        ? needsCheckCount
          ? `확인할 항목 ${needsCheckCount}개`
          : "AI 값 확인 완료"
        : analysisFailed
          ? "AI 실패 · 직접 입력"
          : "입력한 정보 확인",
      done: Boolean(checkForm) && needsCheckCount === 0,
    },
  ];

  return (
    <section className="workspace">
      <RoleBanner
        tone="found"
        who="습득자 · 습득물 등록"
        title="습득물 등록"
        body={isDemo ? "주운 물건을 다른 각도에서 찍은 사진 2장을 올려 주세요. 미리보기에서는 자동 분석 예시를 확인하고 직접 고칠 수 있어요." : "주운 물건을 다른 각도에서 찍은 사진 2장을 올려 주세요. 분석된 특징을 확인하고 직접 고칠 수 있어요."}
        onHome={onHome}
      />

      <RegisterSteps steps={steps} />

      <form
        className="form-layout"
        onSubmit={(event) => {
          event.preventDefault();
          submit(analysisFailed ? "manual" : "auto");
        }}
      >
        <div className="upload-panel">
          <CaptureGuide />
          <Field
            label={`습득물 사진 * (${images.length}/${MAX_REGISTER_IMAGES}장)`}
            hint="첫 사진이 게시판에 보여요."
          >
            <PhotoPicker
              key={fileInputKey}
              name="foundPhotos" multiple fileName={images.length ? `${images.length}장 선택함` : ''}
              disabled={images.length >= MAX_REGISTER_IMAGES || state.loading}
              onChange={(event) => addImages(event.target.files)}
            />
          </Field>
          <div className="chip-group demo-samples" role="group" aria-label="시연용 사진">
            <span className="field-hint">시연용 사진:</span>
            {DEMO_SAMPLES.map((sample) => (
              <button
                key={sample.key}
                type="button"
                className="chip"
                disabled={state.loading}
                onClick={() => loadDemoSample(sample)}
              >
                {sample.label}
              </button>
            ))}
          </div>

          <div className="preview-box">
            {images.length ? (
              <img src={images[0].url} alt="대표 사진 미리보기" />
            ) : (
              <span>사진 미리보기</span>
            )}
          </div>

          {images.length ? (
            <ul className="thumb-list" aria-label="선택한 사진">
              {images.map((item, index) => (
                <li key={item.url} className={`thumb ${index === 0 ? "primary" : ""} ${index >= BASE_REGISTER_IMAGES ? "extra" : ""}`}>
                  <img src={item.url} alt={`선택한 사진 ${index + 1}`} />
                  <span className="thumb-badge">{photoSlotLabel(index)}</span>
                  <div className="thumb-actions">
                    {index !== 0 ? (
                      <button type="button" onClick={() => makePrimary(index)} disabled={state.loading}>
                        대표로
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => removeImage(index)}
                      disabled={state.loading}
                      aria-label={`사진 ${index + 1} 삭제`}
                    >
                      삭제
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}

          {checkForm && analysis.data.photo_hint ? (
            <div className="photo-hint">
              <strong>사진 추가 안내</strong>
              <span>{analysis.data.photo_hint}</span>
            </div>
          ) : null}

          <div className={`integration-note ${analysisFailed ? "failed" : ""}`}>
            <strong>{analysisFailed ? "직접 입력으로 등록할 수 있어요" : isDemo ? "자동 입력 예시" : "사진에서 특징 찾기"}</strong>
            <span>
              {!images.length
                ? (isDemo ? "실제 사진 분석 대신 예시 값을 채워요. 품목과 색상이 다르면 직접 바꿔 주세요." : "기본 사진 2장을 올리면 품목과 특징을 채워요. 사진과 다르면 직접 바꿔 주세요.")
                : !hasBaseImages
                  ? "기본 사진을 한 장 더 올리면 AI 분석을 시작해요."
                  : analysis.status === "loading"
                    ? "AI가 사진을 분석하고 있어요. 기다리지 않고 등록하거나 직접 입력으로 등록해도 됩니다."
                    : checkForm
                      ? needsCheckCount
                        ? `AI가 항목을 골라 두었습니다. 확인이 필요한 항목 ${needsCheckCount}개를 봐 주세요.`
                        : "AI가 항목을 골라 두었습니다. 다르면 고쳐 주세요."
                      : analysisFailed
                        ? `${analysis.message.replace(/[.!?]?\s*$/, ".")} 품목과 항목을 직접 고른 뒤 "직접 입력으로 등록"을 누르면 AI 분석 없이 바로 저장돼요.`
                        : "곧 AI 분석을 시작해요."}
            </span>
            {analysisFailed ? (
              <button className="link-button" type="button" onClick={() => setAnalysisRetry((n) => n + 1)} disabled={state.loading}>
                AI 분석 다시 시도
              </button>
            ) : null}
          </div>

          {registered ? <RegisteredItemStatus item={registered} labels={labels} manual={registered.manual} /> : null}
        </div>

        <div className="form-panel">
          {schemaError ? <div className="form-message error">{schemaError}</div> : null}

          {categoryField ? (
            <CheckFields
              fields={[categoryField]}
              values={answers}
              onChange={changeAnswer}
              ai={aiInfo}
              touched={touched}
            />
          ) : null}

          {formFields.length ? (
            <CheckFields fields={formFields} values={answers} onChange={changeAnswer} ai={aiInfo} touched={touched} />
          ) : null}

          <Field label="눈에 띄는 특징">
            <textarea
              rows="3"
              name="foundDescription" autoComplete="off"
              value={form.description}
              onChange={(event) => updateField("description", event.target.value)}
              placeholder="예: 오른쪽 모서리에 작은 흠집…"
            />
          </Field>

          <div className="two-column">
            <Field label="습득 장소 (선택)">
              <input
                name="foundLocation" autoComplete="off"
                value={form.location}
                onChange={(event) => updateField("location", event.target.value)}
                placeholder="예: 공과대학 1층…"
              />
            </Field>
            <Field label="습득 시각 (선택)">
              <input
                name="foundAt" autoComplete="off"
                type="datetime-local"
                value={form.occurredAt}
                onChange={(event) => updateField("occurredAt", event.target.value)}
              />
            </Field>
          </div>

          {state.message ? (
            <div className={`form-message ${state.error ? "error" : "success"}`} role={state.error ? "alert" : "status"}>
              {state.message}
            </div>
          ) : null}

          <div className="form-actions">
            <button className="primary-button" type="submit" disabled={state.loading}>
              {state.loading ? "등록 중…" : analysisFailed ? "직접 입력으로 등록" : "습득물 등록"}
            </button>
            {!analysisFailed && hasBaseImages && !checkForm ? (
              <button
                className="secondary-button"
                type="button"
                disabled={state.loading}
                onClick={() => submit("manual")}
              >
                AI 없이 직접 등록
              </button>
            ) : null}
            <button className="secondary-button" type="button" onClick={onGoSearch}>
              바로 검색해보기
            </button>
          </div>
          {!hasBaseImages ? (
            <span className="field-hint">기본 사진 {BASE_REGISTER_IMAGES}장이 있어야 등록할 수 있어요.</span>
          ) : null}
        </div>
      </form>
    </section>
  );
}

function searchErrorMessage(status, data) {
  const detail = detailText(data);
  if (status === 502) return `AI 비교가 잠시 실패했어요. 잠시 뒤 다시 검색해 주세요.${detail ? ` (${detail})` : ""}`;
  if (status === 503) return `지금은 AI 검색을 쓸 수 없어요. 운영자에게 알려 주세요.${detail ? ` (${detail})` : ""}`;
  if (status === 429) return "요청이 많아 잠시 막혔어요. 조금 뒤 다시 검색해 주세요.";
  return detail || "검색 중 오류가 발생했습니다.";
}

function SearchView({ onHome, isDemo }) {
  const [schema, schemaError] = useFormSchema();
  const [form, setForm] = useState({
    description: "",
    location: "",
    occurredAt: "",
  });
  const [answers, setAnswers] = useState({ category: OTHER });
  const [image, setImage] = useState(null);
  const [preview, setPreview] = useState(null);
  // status: idle | loading | done | error
  const [search, setSearch] = useState({ status: "idle", data: null, message: "" });
  const [selected, setSelected] = useState(null);
  const [inputError, setInputError] = useState("");
  const searchSeqRef = useRef(0);

  const labels = useMemo(() => fieldLabelMap(schema), [schema]);
  const formFields = fieldsFor(schema, answers.category);
  const filters = useMemo(() => {
    const result = {};
    formFields.forEach((field) => {
      const value = answers[field.key];
      if (value && value !== UNKNOWN) result[field.key] = value;
    });
    return result;
  }, [answers, formFields]);
  const hasCategory = answers.category && answers.category !== UNKNOWN;

  const hasQuery = Boolean(
    form.description.trim() || image || form.location.trim() || form.occurredAt || hasCategory
  );

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  function updateField(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function changeAnswer(key, value) {
    if (key === "category") {
      // 품목을 바꾸면 새 품목에도 유효한 값만 유지
      setAnswers((current) => {
        if (current.category === value) return { category: null };
        const next = emptyAnswers(schema, value);
        fieldsFor(schema, value).forEach((field) => {
          if (validFor(field, current[field.key])) next[field.key] = current[field.key];
        });
        return next;
      });
      return;
    }
    setAnswers((current) => ({ ...current, [key]: value }));
  }

  function handleImage(file) {
    setImage(file || null);
    setPreview(file ? URL.createObjectURL(file) : null);
  }

  async function loadSearchSample(sample) {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}demo-samples/${sample.file}`);
      if (!response.ok) throw new Error(sample.file);
      const blob = await response.blob();
      handleImage(new File([blob], `demo-${sample.file}`, { type: blob.type || "image/jpeg", lastModified: 0 }));
      setAnswers(emptyAnswers(schema, sample.category));
      setInputError("");
    } catch {
      setInputError("시연용 사진을 불러오지 못했어요. 직접 사진을 골라 주세요.");
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (search.status === "loading") return;

    if (!hasQuery) {
      setInputError("기억나는 특징을 적거나, 사진·품목·장소·시간 중 하나를 골라 주세요.");
      document.querySelector('[name="lostDescription"]')?.focus();
      return;
    }
    setInputError("");

    const body = new FormData();
    const description = form.description.trim();
    if (description) body.append("description", description);
    if (form.location.trim()) body.append("location", form.location.trim());
    if (form.occurredAt) body.append("occurred_at", form.occurredAt);
    if (image) body.append("image", image);
    if (hasCategory) {
      body.append("category", answers.category);
      if (Object.keys(filters).length) body.append("filters", JSON.stringify(filters));
    }
    body.append("top_k", "5");

    const seq = ++searchSeqRef.current;
    setSearch((current) => ({ status: "loading", data: current.data, message: "" }));
    setSelected(null);

    try {
      const response = await fetch(apiUrl("/search"), { method: "POST", body });
      const data = await readJson(response);
      if (seq !== searchSeqRef.current) return;

      if (!response.ok || !data) {
        setSearch({ status: "error", data: null, message: searchErrorMessage(response.status, data) });
        return;
      }
      const kind = data.search_kind || (image ? "image" : description ? "text" : "filter_only");
      setSearch({ status: "done", data: { ...data, search_kind: kind, results: data.results || [] }, message: "" });
    } catch {
      if (seq !== searchSeqRef.current) return;
      setSearch({ status: "error", data: null, message: "서버에 연결하지 못했어요. 잠시 뒤 다시 검색해 주세요." });
    }
  }

  const data = search.status === "done" ? search.data : null;
  const results = data?.results || [];
  // 필터만 쓴 검색은 AI 순위가 아니라 일반 목록으로 보여준다
  const ranked = data?.search_kind !== "filter_only";
  const selectedRank = selected ? results.findIndex((item) => item.id === selected.id) + 1 : 0;

  let summary = "";
  if (data) {
    const parts = [];
    if (data.total_found_items !== undefined && data.total_candidates !== undefined && data.total_candidates < data.total_found_items) {
      parts.push(`체크한 항목으로 습득물 ${data.total_found_items}건 중 ${data.total_candidates}건으로 좁혔어요`);
    }
    if (
      ranked &&
      Number.isInteger(data.evaluated_count) &&
      Number.isInteger(data.total_candidates) &&
      data.evaluated_count < data.total_candidates
    ) {
      parts.push(`전체 후보 ${data.total_candidates}건 중 ${data.evaluated_count}건을 확인했어요`);
    }
    summary = parts.join(" · ");
  }

  return (
    <section className="workspace">
      <RoleBanner
        tone="lost"
        who="분실자 · 분실물 찾기"
        title="분실물 찾기"
        body="기억나는 품목이나 장소로 찾아보세요. 선택한 품목을 다시 누르면 품목 제한 없이 검색할 수 있어요."
        onHome={onHome}
      />

      <form className="search-panel" onSubmit={submit}>
        <div className="search-main">
          {schemaError ? <div className="form-message error">{schemaError}</div> : null}
          {schema ? (
            <CheckFields fields={[schema.category_field]} values={answers} onChange={changeAnswer} />
          ) : null}
          {formFields.length ? (
            <CheckFields fields={formFields} values={answers} onChange={changeAnswer} />
          ) : null}

          <Field label="잃어버린 물건의 특징">
            <textarea
              rows="3"
              name="lostDescription" autoComplete="off"
              aria-describedby={inputError ? 'search-error':undefined}
              value={form.description}
              onChange={(event) => updateField("description", event.target.value)}
              placeholder="예: 검정 케이스에 열쇠고리가 달린 이어폰…"
            />
          </Field>

          {inputError ? <div id="search-error" className="form-message error" role="alert">{inputError}</div> : null}

          <div className="two-column">
            <Field label="분실 추정 장소">
              <input
                name="lostLocation" autoComplete="off"
                value={form.location}
                onChange={(event) => updateField("location", event.target.value)}
                placeholder="예: 공과대학 1층…"
              />
            </Field>
            <Field label="분실 추정 시간">
              <input
                name="lostAt" autoComplete="off"
                type="datetime-local"
                value={form.occurredAt}
                onChange={(event) => updateField("occurredAt", event.target.value)}
              />
            </Field>
          </div>
        </div>

        <div className="search-side">
          <Field label="분실물 사진 (선택)">
            <PhotoPicker
              name="lostPhoto" fileName={image?.name} key={image ? 'filled' : 'empty'}
              onChange={(event) => handleImage(event.target.files?.[0])}
            />
          </Field>
          <div className="chip-group demo-samples" role="group" aria-label="시연용 사진">
            <span className="field-hint">시연용 사진:</span>
            {SEARCH_SAMPLES.map((sample) => (
              <button key={sample.key} type="button" className="chip" onClick={() => loadSearchSample(sample)}>
                {sample.label}
              </button>
            ))}
          </div>

          <div className="search-preview">
            {preview ? <img src={preview} alt="검색할 분실물 미리보기" /> : <span>선택한 사진</span>}
          </div>

          {preview ? (
            <button className="link-button" type="button" onClick={() => handleImage(null)}>
              사진 빼기
            </button>
          ) : null}

          <div className="integration-note">
            <strong>{isDemo ? "미리보기 검색" : "검색 결과"}</strong>
            <span>{isDemo ? "선택한 조건에 맞는 물건을 최대 5건 보여줘요. 사진·설명 검색은 실제 AI 비교 대신 예시 순서를 사용해요." : "선택한 조건에 맞는 물건을 최대 5건 보여줘요. 사진과 특징을 보고 내 물건인지 확인해 주세요."}</span>
          </div>

          <button className="primary-button full" type="submit" disabled={search.status === "loading"}>
            {search.status === "loading" ? "찾는 중…" : "습득물 검색"}
          </button>
        </div>
      </form>


      {search.status === "loading" ? (
        <div className="form-message search-message loading" role="status">
          조건에 맞는 물건을 찾고 있어요…
        </div>
      ) : null}

      {search.status === "error" ? (
        <div className="form-message search-message error" role="alert">
          {search.message}
        </div>
      ) : null}

      {data && results.length === 0 ? (
        <div className="form-message search-message empty" role="status">
          조건에 맞는 습득물 후보가 없어요. 체크한 항목을 줄이거나 다른 설명으로 다시 찾아보세요.
          {summary ? ` (${summary})` : ""}
        </div>
      ) : null}

      {results.length > 0 ? (
        <section className="results-section">
          <div className="section-title-row">
            <div>
              <h2>검색 결과 {results.length}건</h2>
              {summary ? <p className="results-summary">{summary}</p> : null}
            </div>
            <span className="demo-badge">{ranked ? (isDemo ? "예시 순위" : "비슷한 순") : "장소·시각·최신 등록순"}</span>
          </div>

          <div className="candidate-grid">
            {results.map((candidate, index) => (
              <CandidateCard
                key={candidate.id}
                candidate={candidate}
                rank={ranked ? index + 1 : null}
                labels={labels}
                onSelect={setSelected}
              />
            ))}
          </div>
        </section>
      ) : null}

      <MatchDashboard
        candidate={selected}
        rank={ranked && selectedRank > 0 ? selectedRank : null}
        labels={labels}
        onClose={() => setSelected(null)}
      />
    </section>
  );
}

export default function App() {
  const [serviceState, setServiceState] = useState({ offline: false });
  useEffect(() => {
    const controller = new AbortController();
    fetch(apiUrl("/"), { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error("backend offline");
        return response.json();
      })
      .then(data => setServiceState({ offline: false, registrationDemo: data.registration_analyzer_mode === 'mock', searchDemo: data.search_analyzer_mode === 'mock' }))
      .catch(() => { if (!controller.signal.aborted) setServiceState({ offline: true }); });
    return () => controller.abort();
  }, []);
  const rawView = new URLSearchParams(window.location.search).get('view');
  const view = ['search', 'register'].includes(rawView) ? rawView : 'home';
  const links = [['home','홈','./'], ['search','분실물 찾기','?view=search'], ['register','습득물 등록','?view=register']];
  const navigate = next => window.location.assign(links.find(([key])=>key===next)[2]);

  return (
    <div className="app-shell">

      <a className="skip-main" href="#content">본문 바로가기</a>
      <header className="mast"><div className="mast-inner">
        <a className="wordmark" href="./" aria-label="FindYU 홈"><BrandMark/><span translate="no">FindYU</span></a>
        <nav className="site-links" aria-label="주요 메뉴">{links.map(([key,label,href])=><a key={key} href={href} aria-current={view===key?'page':undefined}>{label}</a>)}</nav>
        <span className="campus-name"><Icon name="pin" size={15}/>영남대학교</span>
      </div></header>
      {serviceState.offline && <div className="server-notice" role="status">서버에 연결되지 않아 지금은 화면만 볼 수 있어요. 사진 등록·검색·분실물 현황은 서버가 연결되면 동작해요.</div>}
      <main id="content" tabIndex={-1}>
        {view === "home" ? (
          <FindYUHome
            apiUrl={apiUrl}
            assetUrl={assetUrl}
          />
        ) : null}

        {view === "register" ? <RegisterView isDemo={serviceState.registrationDemo} onGoSearch={() => navigate('search')} onHome={() => navigate('home')} /> : null}
        {view === "search" ? <SearchView isDemo={serviceState.searchDemo} onHome={() => navigate('home')} /> : null}
      </main>

      <footer className="footer">
        <span><b translate="no">FindYU</b>　영남대 캠퍼스 분실물 센터</span>
        <span>2026학년도 2학기 AI 서비스 프로젝트</span>
      </footer>
    </div>
  );
}
