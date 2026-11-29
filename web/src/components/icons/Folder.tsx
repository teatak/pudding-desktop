import { createLucideIcon } from "lucide-react";

// 一对开合文件夹，以底边为铰链。合上的底边 x 3–21，图标居中。打开时以底边为基准做两处视觉补偿：底边两端各收 0.75
// （两片外斜会显宽），高度压低 5%（倾斜后投影变矮）；再让后片向左后倾 7°、前片向右前倾 12.5°，两片都是平行四边形，
// 各边延长都落在底边两端。
export const FolderClosed = createLucideIcon("folder-closed", [
  [
    "path",
    {
      d: "M5 3H8.93A2 2 0 0 1 10.58 3.88L11.43 5.12A2 2 0 0 0 13.08 6H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z",
      key: "body",
    },
  ],
  ["path", { d: "M3 10h18", key: "flap" }],
]);

export const FolderOpen = createLucideIcon("folder-open", [
  [
    "path",
    {
      d: "M3.53 18.24 2.04 6.09A2 2 0 0 1 4.03 3.85H7.19A2 2 0 0 1 8.78 4.62L9.78 5.93A2 2 0 0 0 11.37 6.7H16.85A2 2 0 0 1 18.83 8.46L19.08 10.5",
      key: "back",
    },
  ],
  [
    "path",
    {
      d: "M3.53 18.24 5.08 11.28A1 1 0 0 1 6.05 10.5H21.11A1 1 0 0 1 22.09 11.72L20.6 18.43A2 2 0 0 1 18.64 20H5.52A2 2 0 0 1 3.53 18.24",
      key: "front",
    },
  ],
]);
