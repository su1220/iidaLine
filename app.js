// 飯田線 中部天竜発着 往復時刻表アプリ

const MIN_STAY_MINUTES = 5; // 最低滞在時間（分）

// 選択中の出発駅を返す
function getHomeStation() {
  return document.querySelector('input[name="home-station"]:checked').value;
}

// データ格納（ダイヤ種別ごと）
const timetableData = {
  weekday: { up: null, down: null },
  holiday: { up: null, down: null },
};

// === ユーティリティ関数 ===

// 時刻文字列を分に変換（"HH:MM" → 分）
function timeToMinutes(timeStr) {
  if (!timeStr) return null;
  const [h, m] = timeStr.split(":").map(Number);
  return h * 60 + m;
}

// 分を時刻文字列に変換（分 → "HH:MM"）
function minutesToTime(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// 分数を「○時間○分」形式に変換
function formatDuration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}分`;
  if (m === 0) return `${h}時間`;
  return `${h}時間${m}分`;
}

// === データ読み込み ===

// 現在選択中のダイヤ種別のデータを返す
function getUpData() {
  const dayType = document.querySelector('input[name="day-type"]:checked').value;
  return timetableData[dayType].up;
}

function getDownData() {
  const dayType = document.querySelector('input[name="day-type"]:checked').value;
  return timetableData[dayType].down;
}

async function loadData() {
  try {
    const [upWeekday, downWeekday, upHoliday, downHoliday] = await Promise.all([
      fetch("data/up_weekday.json").then((r) => r.json()),
      fetch("data/down_weekday.json").then((r) => r.json()),
      fetch("data/up_holiday.json").then((r) => r.json()),
      fetch("data/down_holiday.json").then((r) => r.json()),
    ]);
    timetableData.weekday.up = upWeekday;
    timetableData.weekday.down = downWeekday;
    timetableData.holiday.up = upHoliday;
    timetableData.holiday.down = downHoliday;
  } catch (e) {
    console.error("時刻表データの読み込みに失敗しました:", e);
    document.getElementById("results").innerHTML =
      '<p class="no-results">時刻表データの読み込みに失敗しました。ローカルサーバーで実行してください。</p>';
  }
}

// === 時刻セレクト初期化 ===

function initTimeSelects() {
  const depSelect = document.getElementById("departure-time");
  const retSelect = document.getElementById("return-time");

  // 4:00〜24:00を30分刻みで生成
  for (let h = 4; h <= 23; h++) {
    for (let m = 0; m < 60; m += 30) {
      const time = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
      depSelect.appendChild(new Option(time, time));
      retSelect.appendChild(new Option(time, time));
    }
  }
  retSelect.appendChild(new Option("24:00", "24:00"));

  // デフォルト: 出発 08:00、帰着 20:00
  depSelect.value = "08:00";
  retSelect.value = "20:00";
}

// 現在時刻ボタン
function setCurrentTime() {
  const now = new Date();
  const h = now.getHours();
  const m = now.getMinutes();
  // 直近の30分刻みに切り下げ
  const roundedM = m < 30 ? 0 : 30;
  const time = `${String(h).padStart(2, "0")}:${String(roundedM).padStart(2, "0")}`;
  const depSelect = document.getElementById("departure-time");
  // 選択肢にあれば設定
  if ([...depSelect.options].some((o) => o.value === time)) {
    depSelect.value = time;
  }
}

// === 検索ロジック ===

// 指定区間で乗車可能な列車を検索
// data: 時刻表データ、fromIdx/toIdx: 駅インデックス
// afterMinutes: この時刻以降に出発する列車を抽出（null=制限なし）
function findTrains(data, fromIdx, toIdx, afterMinutes, beforeArrivalMinutes) {
  const results = [];

  for (const train of data.trains) {
    const depTime = train.times[fromIdx];
    const arrTime = train.times[toIdx];

    // 発着両方に停車する列車のみ
    if (!depTime || !arrTime) continue;

    const depMin = timeToMinutes(depTime);
    const arrMin = timeToMinutes(arrTime);

    // 進行方向チェック（出発より到着が後であること）
    if (arrMin <= depMin) continue;

    // 出発時刻制約
    if (afterMinutes !== null && depMin < afterMinutes) continue;

    // 到着時刻制約
    if (beforeArrivalMinutes !== null && arrMin > beforeArrivalMinutes) continue;

    results.push({
      trainNumber: train.trainNumber,
      type: train.type,
      depTime,
      arrTime,
      depMin,
      arrMin,
    });
  }

  return results;
}

// 往復パターン全探索
function searchRoundTrips(direction, departureAfter, returnBefore) {
  const depMin = timeToMinutes(departureAfter);
  const retMin = timeToMinutes(returnBefore);
  const trips = [];

  // 方面に応じてデータを選択
  // 上り（豊橋方面）: 往路=upData, 復路=downData
  // 下り（辰野方面）: 往路=downData, 復路=upData
  const upData = getUpData();
  const downData = getDownData();
  const outboundData = direction === "up" ? upData : downData;
  const returnData = direction === "up" ? downData : upData;

  // 中部天竜の駅インデックスを取得
  const homeIdxOut = outboundData.stations.indexOf(getHomeStation());
  const homeIdxRet = returnData.stations.indexOf(getHomeStation());

  if (homeIdxOut === -1 || homeIdxRet === -1) {
    console.error("出発駅が見つかりません:", getHomeStation());
    return [];
  }

  // 中部天竜より先の駅を目的地候補として列挙（遠い順）
  // 上りの場合: homeIdxOutより大きいインデックス（豊橋方面）
  // 下りの場合: homeIdxOutより大きいインデックス（辰野方面）
  const destStations = [];
  for (let i = homeIdxOut + 1; i < outboundData.stations.length; i++) {
    destStations.push({
      name: outboundData.stations[i],
      outIdx: i,
      distance: i - homeIdxOut, // 中部天竜からの駅数距離
    });
  }

  // 遠い順にソート
  destStations.sort((a, b) => b.distance - a.distance);

  // 各目的地について往復パターンを探索
  for (const dest of destStations) {
    // 復路データでの目的地インデックスを取得
    const destIdxRet = returnData.stations.indexOf(dest.name);
    if (destIdxRet === -1) continue;

    // 往路: 中部天竜 → 目的地
    const outboundTrains = findTrains(outboundData, homeIdxOut, dest.outIdx, depMin, null);

    // 各往路列車について復路を探索
    for (const outTrain of outboundTrains) {
      // 復路: 目的地 → 中部天竜（往路到着+最低滞在時間以降に出発、帰着制限以内）
      const earliestReturn = outTrain.arrMin + MIN_STAY_MINUTES;
      const returnTrains = findTrains(returnData, destIdxRet, homeIdxRet, earliestReturn, retMin);

      for (const retTrain of returnTrains) {
        const stayMinutes = retTrain.depMin - outTrain.arrMin;
        const totalMinutes = retTrain.arrMin - outTrain.depMin;

        trips.push({
          destination: dest.name,
          distance: dest.distance,
          outbound: outTrain,
          return: retTrain,
          stayMinutes,
          totalMinutes,
        });
      }
    }
  }

  // ソート: 遠い目的地優先 → 出発時刻早い順
  trips.sort((a, b) => {
    if (b.distance !== a.distance) return b.distance - a.distance;
    return a.outbound.depMin - b.outbound.depMin;
  });

  return trips;
}

// === UI描画 ===

// 検索結果カードを描画
function renderResults(trips) {
  const resultsDiv = document.getElementById("results");
  const headerDiv = document.getElementById("results-header");

  if (trips.length === 0) {
    headerDiv.innerHTML = "";
    resultsDiv.innerHTML =
      '<p class="no-results">条件に合う往復パターンが見つかりませんでした。<br>時刻の範囲を広げてお試しください。</p>';
    return;
  }

  headerDiv.innerHTML = `
    <h3>検索結果</h3>
    <p class="result-count">${trips.length}件の往復パターン</p>
  `;

  resultsDiv.innerHTML = trips
    .map(
      (trip) => `
    <div class="trip-card">
      <div class="destination">${trip.destination}</div>
      <div class="leg">
        <span class="label">往路</span>
        <span class="time">${trip.outbound.depTime} → ${trip.outbound.arrTime}</span>
        <span class="train-number">${trip.outbound.trainNumber} ${trip.outbound.type}</span>
      </div>
      <div class="stay-info">滞在 ${formatDuration(trip.stayMinutes)}</div>
      <div class="leg">
        <span class="label">復路</span>
        <span class="time">${trip.return.depTime} → ${trip.return.arrTime}</span>
        <span class="train-number">${trip.return.trainNumber} ${trip.return.type}</span>
      </div>
      <div class="total-time">往復合計 ${formatDuration(trip.totalMinutes)}</div>
    </div>
  `
    )
    .join("");
}

// 路線図描画
function renderRouteMap(direction, reachableStations) {
  const mapDiv = document.getElementById("route-map");
  const data = direction === "up" ? getUpData() : getDownData();

  if (!data) return;

  // 中部天竜のインデックス
  const homeIdx = data.stations.indexOf(getHomeStation());

  // 中部天竜と、それより先の駅のみ表示
  const stationsToShow = data.stations.slice(homeIdx);

  const reachableSet = new Set(reachableStations || []);

  mapDiv.innerHTML = stationsToShow
    .map((name) => {
      const classes = ["station-item"];
      if (name === getHomeStation()) classes.push("home-station");
      if (reachableSet.has(name)) classes.push("reachable");
      return `<div class="${classes.join(" ")}">${name}</div>`;
    })
    .join("");
}

// === 検索実行 ===

function doSearch() {
  const direction = document.querySelector('input[name="direction"]:checked').value;
  const departureAfter = document.getElementById("departure-time").value;
  const returnBefore = document.getElementById("return-time").value;

  if (!getUpData() || !getDownData()) {
    alert("時刻表データが読み込まれていません。");
    return;
  }

  // 出発時刻 < 帰着時刻チェック
  if (timeToMinutes(departureAfter) >= timeToMinutes(returnBefore)) {
    alert("帰着時刻は出発時刻より後にしてください。");
    return;
  }

  const trips = searchRoundTrips(direction, departureAfter, returnBefore);

  // 到達可能な目的地を抽出
  const reachable = [...new Set(trips.map((t) => t.destination))];

  renderResults(trips);
  renderRouteMap(direction, reachable);
}

// === 初期化 ===

document.addEventListener("DOMContentLoaded", async () => {
  initTimeSelects();
  await loadData();

  // 初期路線図表示
  const direction = document.querySelector('input[name="direction"]:checked').value;
  renderRouteMap(direction, []);

  // イベントリスナー
  document.getElementById("search-btn").addEventListener("click", doSearch);
  document.getElementById("now-btn").addEventListener("click", setCurrentTime);

  // 方面切り替え時に路線図を更新
  document.querySelectorAll('input[name="direction"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      renderRouteMap(radio.value, []);
      document.getElementById("results").innerHTML = "";
      document.getElementById("results-header").innerHTML = "";
    });
  });

  // 出発駅切り替え時に路線図更新＋結果クリア
  document.querySelectorAll('input[name="home-station"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      const direction = document.querySelector('input[name="direction"]:checked').value;
      renderRouteMap(direction, []);
      document.getElementById("results").innerHTML = "";
      document.getElementById("results-header").innerHTML = "";
    });
  });

  // ダイヤ種別切り替え時に結果をクリア
  document.querySelectorAll('input[name="day-type"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      const direction = document.querySelector('input[name="direction"]:checked').value;
      renderRouteMap(direction, []);
      document.getElementById("results").innerHTML = "";
      document.getElementById("results-header").innerHTML = "";
    });
  });
});
