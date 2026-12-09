# 新專案參考 · Arch 戰鬥主幹

適用於已評估用 Arch 持有整個模擬世界和表現世界的新專案。若採用現有引擎、TDE 或獨立 ECS 模組，按該專案已選方案的資料擁有權及接入邊界辦理。

- 依賴方向為 `HotUpdate → Logic → Config`。Logic 為獨立純 C# 組件集，二維數學使用 `Unity.Mathematics.float2`。`RunSession.StepFrame(dt)` 接收有限正 dt 和完整 InputFrame，`BattleSimulation` 在顯式系統數組上以固定順序推進，每系統每 tick 一次，`BeginProfiling/Update/EndProfiling` 成對。讀寫順序以實際構造實參、移動與後續消費方的依賴為準。
- 邏輯世界讀純資料 `PrototypeConfigTable`，按 Sn 獲取共享原型，組件保存當局可變值。`RunSnapshot/GameEvent` 是 Unity 表現的輸入。獨立的表現 World 用快照更新姿態、動畫與翻轉。
- `LocalTransformComponent` 表達位置、Z 旋轉弧度和 XY 縮放。`TransformBinding` 映射槽位，`WriteTransformSystem` 經查詢和 TransformAccess 批次提交，修訂號用於跳過未變節點。根姿態、裝備軸和幀尾批次分別在其讀者之前提交。退出先完成 Jobs、解綁、釋放 Native 緩衝與自建資源，重進重新建綁。
- 驗收獨立邏輯固定輸入重放的狀態、事件次數及順序，並在引擎中驗證首次進入、再次進入、池化重用和構建目標上的實際表現。
