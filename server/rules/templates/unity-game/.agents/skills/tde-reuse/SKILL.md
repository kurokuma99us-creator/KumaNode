---
name: tde-reuse
description: 在已採用相應套件的 Unity／團結實現選用、接入、升級或驗證 TopDown Engine 及 More Mountains 隨包模組時使用。
---

# 重用 TDE 與 More Mountains 組件

從已批准的行為、當前功能擁有者、已有 Prefab／配置和目標平台開始。按能力匹配已導入組件；資源庫持有、原始碼已導入、本專案已接線、在目標環境驗過分別記錄。先核對本機已導入版本的 readme、隨包子庫、組件集、宏及 Prefab 的實際序列化欄位。以本機原始碼和資產驗證 API 簽名。存在相容回移時核對變更清單和相依範圍，保留既有補丁。

| 需求 | 優先核對的原始碼與邊界 |
| --- | --- |
| 角色、移動、裝備與索敵 | 在 `Common/Scripts` 下查 Character、TopDownController2D、CharacterAbility、CharacterHandleWeapon、WeaponAim2D、Health 和 AIBrain。在專案 Prefab／變體保存引用，CharacterAbility 的外部驅動等 `AbilityInitialized`。子節點能力登記到 `AdditionalAbilityNodes`。ScriptDrivenInput 與專案輸入一致，避免並存兩套剛體驅動、冷卻和扣血。 |
| 鏡頭、標記、時間和池 | 查 `Common/ScriptsCinemachine` 與 `ThirdParty/MoreMountains/MMTools`。重用現有 Brain，查接收器和頻道。全局時間由一個擁有者修改和還原。MMFollowTarget 可顯隱的物件核對禁用更新選項。池實例在退出和重進時清除目標、獎勵標記、事件與協程。 |
| MMFeedbacks 與音頻 | MMF_Player 控制表現，傷害、發獎、扣費由業務擁有者處理。核對 Scaled／Unscaled、DurationMultiplier、InterruptsOnStop、自動禁用與恢復初始值。退出本輪後註銷接收器，停用和清理活動的原生反饋／飄字。移動的 Spawner 與本輪固定池節點分開。音頻需驗證音源、監聽、頻道與真實播放。 |
| MMInterface | 從隨包樣例 Prefab 派生，綁定已有 EventSystem／InputSystemUIInputModule。通過控制項事件調用業務介面，恢復遮罩、焦點、監聽與時間。只在本地存在且任務採用的控制項上驗證。 |
| InventoryEngine | 在 `ThirdParty/MoreMountains/InventoryEngine` 下區分 InventoryItem 的物品定義、Inventory 的內容、InventoryDisplay 的展示與 CharacterInventory 的裝備接線。確認目標容器、玩家、保存時機、恢復和清理範圍，再接 Use／Equip。 |

若組件行為與批准需求有差異，先驗證其公開配置及擴展點，專案適配放業務資產或組件集的維護位置。例如接觸傷害、移動後的在途結果、共享狀態或獎勵發放時機須用專案用例核對，不能僅以 Demo 有同名組件作結論。版本或供應商原始碼變更單列差異，核對 GUID、組件集、設置覆蓋、許可及可恢復範圍。

在最小專案用例中驗證初始化、操作、生效順序、停用與重進。涉及輸入、鏡頭、反饋或平台能力時在相應實例或設備取證，報告版本、專案接線、觀察結果與未覆蓋的目標。
