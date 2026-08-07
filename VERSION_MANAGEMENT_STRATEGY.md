# [문서] 배틀쉽 웹 프로젝트 버전 관리 및 개발 분리 추천 전략 보고서

## 1. 프로젝트 버전 관리 목적 (Objective)
현재 완성된 **Version 1.0 (MVP)**의 안정적인 동작 상태를 100% 보증 및 원본 상태로 보존하면서, 향후 진행될 **Version 2.0+ 신규 기능 개발(예: 원격 온라인 서버, 맞춤 테마, 전술 스킬 등)** 시 기존 코드가 훼손되거나 회귀 버그(Regression Bug)가 발생하는 것을 완벽히 방지하는 시스템 관리 체계를 구축합니다.

---

## 2. 권장 버전 관리 전략 (Recommended Versioning Strategy)

### 📁 전략 1: 물리적 폴더 아카이빙 & 격리 (Directory Isolation)
- **`Ms_Hit/v1.0/` (동결 아카이브)**:
  - 현재 검증 완료된 v1.0의 모든 코드(`index.html`, `css/`, `js/`)를 `v1.0/` 폴더로 물리적 분리 복사하였습니다.
  - 이 폴더는 향후 어떤 개발 작업이 진행되더라도 **절대 수정하지 않는 롤백 기준선(Baseline)**으로 유지됩니다.
- **`Ms_Hit/` (루트 작업 공간)**:
  - 향후 v2.0 개발 진행 시 루트 디렉토리에서 자유롭게 실험 및 기능을 확장합니다.

---

### 🌿 전략 2: Git 브랜칭 및 태깅 (Git Branching & Tagging)

```
(main / master) --------[v1.0.0 Tag]---------------------> [v2.0.0 Tag]
                            \                               /
(feature/v2-online)          \------> [v2.0 개발 진행] -----/
```

1. **`main` 브랜치**: 항상 안정적인 릴리즈 코드만 유지.
2. **`v1.0.0` 태그 (Release Tag)**:
   - 명령어로 v1.0 상태 시점을 Git 태그로 영구 기록:
     ```bash
     git tag -a v1.0.0 -m "Battleship Web MVP v1.0 Release"
     ```
3. **`feature/v2.0` 신규 기능 브랜치**:
   - v2.0 개발 시 별도 브랜치를 생성하여 작업 후 검증이 완료되었을 때만 `main`에 병합:
     ```bash
     git checkout -b feature/v2-enhancements
     ```

---

## 3. 개발 원칙 (Development Guidelines for Future Features)

1. **v1.0 불변의 원칙 (Immutability Rule)**:
   - `v1.0/` 하위 폴더의 코드는 버그 수정이라 할지라도 새로 복사본을 만들어 작업하며, 기존 v1.0 아카이브는 고정 보관합니다.
2. **모듈식 확장 (Modular Extension)**:
   - 신규 기능 추가 시 기존 `Board.js`나 `game.js`를 통째로 고치기보다 확장 클래스(e.g., `AdvancedGameController extends GameController`)를 신규 파일로 작성하여 상속/조합합니다.
3. **하위 호환성 유지 (Backward Compatibility)**:
   - 저장 데이터 구조나 P2P 메세지 포맷 변경 시 v1.0 방 코드 접속 시에도 하위 호환이 지원되도록 버전 핑(Version Ping)을 전송합니다.

---

## 4. 향후 v2.0 확장 로드맵 제안 (v2.0 Roadmap Proposal)

1. **전적 및 승률 기록 (Local Stats Tracker)**:
   - 브라우저 LocalStorage를 활용하여 딸과의 대전 승패 기록, 격침율, 최단 턴 승리 기록 보관.
2. **사운드 및 지휘소 테마 선택 기능**:
   - 클래식 다크 테마 외에 태평양 해전 테마, 레트로 8비트 사운드 테마 등 맞춤형 커스텀 테마 전환.
3. **특수 전술 스킬 모드 (Tactical Recon Skills)**:
   - 1회용 정찰기(3x3 영역 무작위 스캔), 어뢰 사격 등 선택형 특수 모드 추가.
