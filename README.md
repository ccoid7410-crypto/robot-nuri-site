# 로봇누리 부스 체험 신청 페이지

로봇누리 부스 체험 시간대 선택 및 1인(개인) / 2인(페어) 신청을 받는 정적 웹 페이지입니다.

## Docker로 실행하기

### Docker Compose 사용 (권장)
```bash
docker compose up -d --build
```
실행 후 브라우저에서 `http://localhost:8090` 으로 접속합니다.

> 다른 포트를 쓰고 싶다면: `APP_PORT=18080 docker compose up -d --build`

### Docker CLI 직접 사용
```bash
docker build -t robot-nuri-booth .
docker run -d -p 8090:80 --name robot-nuri-booth robot-nuri-booth
```

## GitHub 업로드 방법
1. GitHub에서 새 저장소(Repository)를 생성합니다.
2. 아래 명령어로 원격 저장소를 연결하고 푸시합니다.
```bash
git remote add origin https://github.com/<사용자명>/<저장소명>.git
git branch -M main
git push -u origin main
```
