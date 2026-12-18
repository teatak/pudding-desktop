// 品牌 logo SVG 集合。
// BrandIcon 支持两种形态：
//   - badge（默认）：外层容器统一负责内边距、背景与裁切，适合设置页、预设卡片等展示场景
//   - mark：裸品牌图形（无圆形/圆角底托，MiMo 保留紧凑橙色圆角方块），适合紧凑列表与选择器
// 各品牌 SVG 的 viewBox 紧贴图形本体并做光学居中。
//
// 数据来源:simple-icons.org (gemini / openai / claude) + Buzz favicon + Xiaomi logo (mimo)。
// 各厂商品牌 / 商标 © 各自所有,这里只用于 UI 标识用途,不做商品化。
//
// 设计原则:
//   1. SVG 元素自身不再内置大留白，由外层 badge 内边距或 data URL 容器统一控制留白比例
//   2. 绝大多数单色 mark 使用 currentColor，由外部（badge 白字 / mark 明暗主题色）赋予颜色
//   3. Gemini 保留原 SVG 多色渐变

import type { CSSProperties } from "react";
import { useId } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { IdentityIcon, type IdentityIconRadius, type IdentityIconShape, type IdentityIconSize } from "@/components/IdentityIcon";
import { cn } from "@/lib/utils";

// https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg
function CopilotIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="1 1 14 14" xmlns="http://www.w3.org/2000/svg" className={className} fill="currentColor" aria-hidden>
      <path fillRule="evenodd" d="M7.99816 14.2779C12.0678 14.2779 14.9997 11.6274 14.9997 10.9574V9.3189C14.939 8.77306 14.4165 7.82349 13.6074 7.48636C13.5959 7.42498 13.5859 7.36153 13.5756 7.29542C13.5506 7.13548 13.5231 6.95977 13.4649 6.75954C13.6409 6.31508 13.6873 5.81187 13.6873 5.31135C13.6873 4.54947 13.5757 3.76321 13.0811 3.13712C12.5745 2.4959 11.7737 2.15372 10.6972 2.03411C9.64215 1.91688 8.71828 2.06409 8.12157 2.70342C8.07827 2.74981 8.0345 2.79812 7.99655 2.84746C7.95861 2.79812 7.91805 2.74981 7.87475 2.70342C7.27804 2.06409 6.35416 1.91688 5.29908 2.03411C4.22263 2.15372 3.42181 2.4959 2.91521 3.13712C2.42057 3.76321 2.30905 4.54947 2.30905 5.31135C2.30905 5.81187 2.35539 6.31508 2.53142 6.75954C2.47323 6.95977 2.44574 7.13542 2.42072 7.29536C2.41037 7.3615 2.40044 7.42496 2.38893 7.48636C1.57983 7.82349 1.05728 8.77306 0.996582 9.3189V10.9574C0.996582 11.6274 3.92849 14.2779 7.99816 14.2779ZM10.5523 3.33859C9.63863 3.23707 9.25001 3.41798 9.0811 3.59896C8.90273 3.79007 8.76738 4.19254 8.86971 5.0112C8.94909 5.64627 9.13423 6.08757 9.41018 6.36929C9.67188 6.63645 10.0966 6.8426 10.8435 6.8426C11.6506 6.8426 11.9631 6.66867 12.1051 6.51046C12.2619 6.33577 12.3748 6.00462 12.3748 5.31135C12.3748 4.64141 12.2675 4.22455 12.0513 3.95077C11.8469 3.69214 11.4446 3.43773 10.5523 3.33859ZM6.91639 3.59896C6.74748 3.41798 6.35886 3.23707 5.44518 3.33859C4.55289 3.43773 4.15058 3.69214 3.94624 3.95077C3.72994 4.22455 3.62271 4.64141 3.62271 5.31135C3.62271 6.00462 3.73563 6.33577 3.89239 6.51046C4.03436 6.66867 4.34693 6.8426 5.15396 6.8426C5.90092 6.8426 6.32561 6.63645 6.58731 6.36929C6.86326 6.08757 7.0484 5.64627 7.12778 5.0112C7.23011 4.19254 7.09476 3.79007 6.91639 3.59896ZM7.99818 12.9788C9.99307 12.9788 12.0088 12.0076 12.3748 11.7248V8.00133L12.3546 7.90026C11.9257 8.08369 11.4142 8.1551 10.8435 8.1551C9.84049 8.1551 9.04148 7.86851 8.47257 7.28773C8.28092 7.09208 8.12536 6.87308 7.99978 6.6378C7.8742 6.87308 7.71544 7.09208 7.52378 7.28773C6.95488 7.86851 6.15587 8.1551 5.15283 8.1551C4.58212 8.1551 4.07068 8.08369 3.6418 7.90026L3.62158 8.00133V11.7248C3.98755 12.0076 6.00329 12.9788 7.99818 12.9788Z" />
      <path d="M6.46854 9.0301C6.83097 9.0301 7.12479 9.32391 7.12479 9.68635V10.9988C7.12479 11.3613 6.83097 11.6551 6.46854 11.6551C6.1061 11.6551 5.81229 11.3613 5.81229 10.9988V9.68635C5.81229 9.32391 6.1061 9.0301 6.46854 9.0301Z" />
      <path d="M10.1873 9.68635C10.1873 9.32391 9.89347 9.0301 9.53104 9.0301C9.1686 9.0301 8.87479 9.32391 8.87479 9.68635V10.9988C8.87479 11.3613 9.1686 11.6551 9.53104 11.6551C9.89347 11.6551 10.1873 11.3613 10.1873 10.9988V9.68635Z" />
    </svg>
  );
}

// Grok Build retains Cursor's cube. https://cdn.agentclientprotocol.com/registry/v1/latest/cursor.svg
function GrokBuildIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 466.73 532.09" xmlns="http://www.w3.org/2000/svg" className={className} fill="currentColor" aria-hidden>
      <path d="M457.43,125.94L244.42,2.96c-6.84-3.95-15.28-3.95-22.12,0L9.3,125.94c-5.75,3.32-9.3,9.46-9.3,16.11v247.99c0,6.65,3.55,12.79,9.3,16.11l213.01,122.98c6.84,3.95,15.28,3.95,22.12,0l213.01-122.98c5.75-3.32,9.3-9.46,9.3-16.11v-247.99c0-6.65-3.55-12.79-9.3-16.11h-.01ZM444.05,151.99l-205.63,356.16c-1.39,2.4-5.06,1.42-5.06-1.36v-233.21c0-4.66-2.49-8.97-6.53-11.31L24.87,145.67c-2.4-1.39-1.42-5.06,1.36-5.06h411.26c5.84,0,9.49,6.33,6.57,11.39h-.01Z" />
    </svg>
  );
}

// https://cdn.agentclientprotocol.com/registry/v1/latest/opencode.svg
function OpenCodeIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="2 2 12 12" xmlns="http://www.w3.org/2000/svg" className={className} fill="currentColor" aria-hidden>
      <path fillRule="evenodd" d="M13 14H3V2H13V14ZM10.5 4.4H5.5V11.6H10.5V4.4Z" />
    </svg>
  );
}

// https://cdn.agentclientprotocol.com/registry/v1/latest/qoder.svg
function QoderIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" className={className} fill="currentColor" aria-hidden>
      <path d="M376.91904 130.12992c-66.9696 17.45408-106.24 40.54528-153.5744 89.41056-49.21856 51.01568-80.41984 111.69792-91.17696 176.9472-5.376 33.82784-5.64736 179.35872-0.26624 209.16224 9.41056 51.28192 36.57728 97.46944 73.69216 124.31872 19.6352 14.49984 297.99936 159.75936 320.59392 167.54688 16.13824 5.63712 26.624 7.24992 53.79072 8.32 29.58336 1.0752 37.11488 0.27136 62.39744-5.90336 28.50816-6.71232 62.1312-18.52928 79.88224-28.19584l9.14432-4.83328 25.81504 12.0832c22.3232 10.4704 28.77952 12.34944 47.87712 13.42464 20.1728 1.0752 23.3984 0.5376 39.26528-6.97856 20.1728-9.40032 36.57728-24.704 45.45536-42.96192L896 829.8496V427.09504l-6.18496-21.4784c-12.91264-45.1072-36.31104-80.55296-67.77856-104.18176-21.7856-16.37888-301.76768-163.7888-325.43232-171.5712-13.45024-4.3008-26.09152-5.90848-53.79072-6.71744-33.35168-0.80384-38.7328-0.26624-65.8944 6.98368z m99.51232 69.00736c11.29472 3.75808 142.54592 71.69024 147.38432 75.9808 1.08032 1.0752-3.2256 3.49184-9.41056 5.376-22.3232 6.7072-69.12 33.024-93.06112 52.62336-64.54784 53.16608-110.26944 132.9152-121.2928 211.85024-3.23072 23.6288-3.76832 176.4096-0.54272 195.47136 1.0752 7.24992 1.6128 12.88704 1.0752 12.88704-0.80384 0-33.88416-17.18272-73.9584-38.39488-80.41984-42.15296-94.94528-52.62848-109.19936-79.2064-15.05792-27.92448-16.67584-41.08288-16.67584-133.9904 0-92.89728 1.34656-104.71424 16.13824-142.30528 34.42688-89.41056 110.27456-151.16288 203.0592-165.66272 13.184-1.87904 43.30496 0.80384 56.48384 5.37088z m260.88448 139.35104c45.45536 11.81184 75.84768 45.37856 84.992 93.70624 2.95936 15.3088 3.2256 377.51808 0.26624 381.81376-1.0752 1.6128-4.57216 4.29568-7.79776 6.17472-5.10976 2.41664-11.02848 0.5376-41.4208-13.15328-20.43904-9.40032-39.26528-16.11264-44.37504-16.11264-5.64736 0-19.0976 5.37088-36.57728 14.49984-28.24192 14.76608-64.8192 26.58304-93.59872 29.80352-33.88928 4.02944-73.15456-10.20416-96.55296-34.90304-15.06304-15.8464-21.7856-28.73344-28.50816-53.70368-7.26528-28.72832-6.72768-30.06976 18.0224-48.32768 49.4848-36.52096 94.6688-98.81088 115.10784-159.49312 11.83232-35.1744 13.71648-50.74944 15.32928-118.94784l1.34656-66.31936 16.94208-5.64224c40.3456-13.42464 69.92896-16.37376 96.82432-9.3952z m-187.72992 110.08512c-1.6128 40.00768-6.99392 62.29504-23.3984 96.6656-10.75712 22.5536-36.31104 59.06944-49.75616 71.15264l-7.26016 6.71232 1.0752-40.27904c1.34144-34.36544 2.41664-43.4944 8.87296-63.09376 12.6464-38.66624 32.54272-74.37824 58.09664-103.10656 9.50272-10.74176 13.62432-0.09216 12.36992 31.9488z" />
    </svg>
  );
}

export function GeminiIcon({ className }: { className?: string }) {
  // useId 防止同页面多次渲染时 gradient id 冲突(SSR / list 渲染都安全)
  const uid = useId().replace(/:/g, "");
  const idGreen = `gemini-green-${uid}`;
  const idRed = `gemini-red-${uid}`;
  const idYellow = `gemini-yellow-${uid}`;
  // Gemini sparkle path:4 个尖端 + concave sides(凹弧),所有 4 层 path 共用此 d
  const sparkleD = "M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z";
  return (
    <svg
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <defs>
        {/* lobehub 风格的 4 层叠加多色实现 — 比 4-radial-gradient+mask 简洁:
            · 蓝(#3186FF)作 base layer,fill sparkle 全形
            · 3 个 linearGradient 各自从一段坐标线性渐变,stop-opacity 1→0 fade out
            · 4 层 path 用相同 d,叠加后产生 4 角各自主色 + 中央混合的 Google 官方多色效果
            渐变坐标用 userSpaceOnUse,跟着 path 自身坐标走。 */}
        <linearGradient id={idGreen} gradientUnits="userSpaceOnUse" x1="7" x2="11" y1="15.5" y2="12">
          <stop stopColor="#08B962" />
          <stop offset="1" stopColor="#08B962" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={idRed} gradientUnits="userSpaceOnUse" x1="8" x2="11.5" y1="5.5" y2="11">
          <stop stopColor="#F94543" />
          <stop offset="1" stopColor="#F94543" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={idYellow} gradientUnits="userSpaceOnUse" x1="3.5" x2="17.5" y1="13.5" y2="12">
          <stop stopColor="#FABC12" />
          <stop offset="0.46" stopColor="#FABC12" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={sparkleD} fill="#3186FF" />
      <path d={sparkleD} fill={`url(#${idGreen})`} />
      <path d={sparkleD} fill={`url(#${idRed})`} />
      <path d={sparkleD} fill={`url(#${idYellow})`} />
    </svg>
  );
}

export function OpenAIIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="-1 -1 26 26"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <path
        d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.4069-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function ClaudeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <path
        d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function MimoIcon({ className }: { className?: string }) {
  // MiMo 使用 Xiaomi 官方 "mi" 几何字标;背景由 BrandIcon 统一绘制。
  // Source: https://upload.wikimedia.org/wikipedia/commons/2/29/Xiaomi_logo.svg
  return (
    <svg
      viewBox="8.5 8.5 36 36"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <path
        d="M41.488 16.639 37.325 16.639C37.147 16.639 37.002 16.78 37.002 16.955L37.002 35.95C37.002 36.123 37.147 36.265 37.325 36.265L41.488 36.265C41.665 36.265 41.811 36.123 41.811 35.95L41.811 16.955C41.811 16.78 41.665 16.639 41.488 16.639"
        fill="currentColor"
      />
      <path
        d="M27.274 16.639 11.417 16.639C11.238 16.639 11.095 16.78 11.095 16.955L11.095 35.95C11.095 36.123 11.238 36.265 11.417 36.265L15.581 36.265C15.758 36.265 15.905 36.123 15.905 35.95L15.905 21.042C15.905 20.87 16.048 20.727 16.226 20.727L25.196 20.727C27.718 20.727 28.434 22.659 28.434 23.905L28.434 35.95C28.434 36.123 28.579 36.265 28.757 36.265L32.919 36.265C33.096 36.265 33.241 36.123 33.241 35.95L33.241 22.475C33.241 21.363 33.107 19.765 31.673 18.358C30.173 16.89 28.804 16.639 27.274 16.639"
        fill="currentColor"
      />
      <path
        d="M24.357 24.204 19.986 24.204C19.807 24.204 19.661 24.346 19.661 24.52L19.661 35.952C19.661 36.124 19.807 36.266 19.986 36.266L24.357 36.266C24.534 36.266 24.679 36.124 24.679 35.952L24.679 24.52C24.679 24.346 24.534 24.204 24.357 24.204"
        fill="currentColor"
      />
    </svg>
  );
}

export function DeepSeekIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <path
        d="M23.748 4.651c-.254-.124-.364.113-.512.233-.051.04-.094.09-.137.137-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.155-.708-.311-.955-.65-.172-.24-.219-.509-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.094.172.187.129.323-.082.28-.18.553-.266.833-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836.27-.098.094-.433-.778-.428-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136 9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653 1.857 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.132-.284 4.994-1.86.47.234.962.328 1.78.398.629.058 1.235-.031 1.705-.129.735-.155.684-.836.418-.961-2.155-1.004-1.682-.595-2.112-.926 1.095-1.295 2.768-3.598 3.284-6.733.05-.346.115-.834.108-1.114-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16-.39.024-.32.472-.234.763.09.288.207.487.371.74.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.168-1.361-.801-2.5-1.86-3.301-3.306-.775-1.393-1.225-2.888-1.299-4.482-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774.868.86 1.525 1.887 2.202 2.89.72 1.066 1.494 2.082 2.48 2.915.348.291.626.513.892.677-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287.3.3 0 0 1 .113.074.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078.253.253 0 0 1-.114-.358 1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.392.451.462.576.685.915.176.264.336.536.446.848.066.194-.02.353-.25.45"
        fill="currentColor"
      />
    </svg>
  );
}

export function QwenIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="-0.5 -0.5 25 25"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <path
        d="M23.919 14.545 20.817 9.17l1.47-2.544a.56.56 0 0 0 0-.566l-1.633-2.83a.57.57 0 0 0-.49-.283h-6.207L12.487.402a.57.57 0 0 0-.49-.284H8.732a.56.56 0 0 0-.49.284L5.139 5.775h-2.94a.56.56 0 0 0-.49.284L.077 8.887a.56.56 0 0 0 0 .567L3.18 14.83l-1.47 2.545a.56.56 0 0 0 0 .566l1.634 2.83a.57.57 0 0 0 .49.283h6.205l1.47 2.545a.57.57 0 0 0 .49.284h3.266a.57.57 0 0 0 .49-.284l3.104-5.375h2.94a.57.57 0 0 0 .49-.283l1.634-2.828a.55.55 0 0 0-.004-.568M8.733.686l1.634 2.828-1.634 2.828H21.8L20.164 9.17H7.425L5.63 6.06Zm1.306 19.801-6.205-.002 1.634-2.83h3.265L2.201 6.344h3.267q3.182 5.517 6.367 11.032zm10.124-5.66L18.53 12l-6.532 11.315-1.634-2.83c2.129-3.673 4.25-7.351 6.373-11.028h3.592l3.102 5.374z"
        fill="currentColor"
      />
    </svg>
  );
}

export function MoonshotIcon({ className }: { className?: string }) {
  // Kimi 24px app-icon variant. The source mark is a wordmark glyph; this keeps
  // the recognizable K form without the tiny corner accent that reads noisy here.
  return (
    <svg
      viewBox="4.9 4.85 15 15"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <path
        d="M6.15 5.6h1.8c.18 0 .33.15.33.34v5.03c0 .28.34.42.54.23l5.7-5.5c.06-.06.15-.1.24-.1h2.86c.29 0 .43.35.22.54l-5.24 4.96c-.17.16-.16.44.03.58l4.2 3.05c.58.42 1.2.68 1.9.78.16.02.27.16.27.32v2.36c0 .2-.17.35-.37.33a6.85 6.85 0 0 1-3.04-1.12l-4.69-3.43a.36.36 0 0 0-.47.04l-1.98 1.92a.37.37 0 0 0-.11.26v2.58c0 .18-.15.33-.33.33H6.15a.33.33 0 0 1-.33-.33V5.94c0-.19.15-.34.33-.34z"
        fill="currentColor"
      />
    </svg>
  );
}

export function GrokIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="-1 -1 26 26"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <path
        d="M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z"
        fill="currentColor"
      />
    </svg>
  );
}

export function ZhipuIcon({ className }: { className?: string }) {
  // Z.ai / GLM 官方 Z 形字标。Source: https://z-cdn.chatglm.cn/z-ai/static/logo.svg
  return (
    <svg
      viewBox="4.5 4.5 21 21"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <path
        d="m15.47 7.1-1.3 1.85c-.2.29-.54.47-.9.47h-7.1V7.09c-.01.01 9.3.01 9.3.01z"
        fill="currentColor"
      />
      <path d="M24.3 7.1 13.14 22.91H5.7L16.86 7.1z" fill="currentColor" />
      <path
        d="m14.53 22.91 1.31-1.86c.2-.29.54-.47.9-.47h7.09v2.33z"
        fill="currentColor"
      />
    </svg>
  );
}

export function OpenRouterIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="8 -46 385 385"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <path
        d="M303.9475,17.19926c42.79734,0,77.48933,34.69327,77.48933,77.48933s-34.69199,77.48933-77.48933,77.48933l76.86166,76.86244c9.76367,9.76313,2.84903,26.45667-10.95697,26.45667h-220.88335c-71.32686,0-129.14889-57.82202-129.14889-129.14889S77.64197,17.19926,148.96884,17.19926h154.97866ZM148.96884,68.85881c-42.79607,0-77.48933,34.69327-77.48933,77.48933s34.69327,77.48933,77.48933,77.48933,77.48933-34.69327,77.48933-77.48933-34.69327-77.48933-77.48933-77.48933Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function BuzzIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="5 5 54 54"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <path d="M32 8.48 52.33 20.24v23.52L32 55.52 11.67 43.76V20.24L32 8.48Z" fill="none" stroke="currentColor" strokeWidth="2.85" strokeLinejoin="round" />
      <path
        d="M26.54 31.16c-4.28-4.03-9.91-2.69-11.09 2.02-1.01 4.2 4.03 6.8 10.25 4.54M37.46 31.16c4.28-4.03 9.91-2.69 11.09 2.02 1.01 4.2-4.03 6.8-10.25 4.54"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.18"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M26.54 30.32a5.46 5.46 0 0 1 10.92 0v9.24a5.46 5.46 0 0 1-10.92 0V30.32Z" fill="none" stroke="currentColor" strokeWidth="2.85" strokeLinejoin="round" />
      <path d="M26.54 33.85h10.92v4.45H26.54Z" fill="currentColor" />
      <path d="M26.96 33.85h10.08M26.96 38.3h10.08" fill="none" stroke="currentColor" strokeWidth="2.52" strokeLinecap="round" />
      <path
        d="M29.48 24.44c-1.01-3.36-3.02-5.04-5.29-4.45-1.68.42-2.35 1.76-2.27 3.61M34.52 24.44c1.01-3.36 3.02-5.04 5.29-4.45 1.68.42 2.35 1.76 2.27 3.61"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.18"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function OllamaIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="-1 -1 26 26"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <path
          d="M16.361 10.26a.894.894 0 0 0-.558.47l-.072.148.001.207c0 .193.004.217.059.353.076.193.152.312.291.448.24.238.51.3.872.205a.86.86 0 0 0 .517-.436.752.752 0 0 0 .08-.498c-.064-.453-.33-.782-.724-.897a1.06 1.06 0 0 0-.466 0zm-9.203.005c-.305.096-.533.32-.65.639a1.187 1.187 0 0 0-.06.52c.057.309.31.59.598.667.362.095.632.033.872-.205.14-.136.215-.255.291-.448.055-.136.059-.16.059-.353l.001-.207-.072-.148a.894.894 0 0 0-.565-.472 1.02 1.02 0 0 0-.474.007Zm4.184 2c-.131.071-.223.25-.195.383.031.143.157.288.353.407.105.063.112.072.117.136.004.038-.01.146-.029.243-.02.094-.036.194-.036.222.002.074.07.195.143.253.064.052.076.054.255.059.164.005.198.001.264-.03.169-.082.212-.234.15-.525-.052-.243-.042-.28.087-.355.137-.08.281-.219.324-.314a.365.365 0 0 0-.175-.48.394.394 0 0 0-.181-.033c-.126 0-.207.03-.355.124l-.085.053-.053-.032c-.219-.13-.259-.145-.391-.143a.396.396 0 0 0-.193.032zm.39-2.195c-.373.036-.475.05-.654.086-.291.06-.68.195-.951.328-.94.46-1.589 1.226-1.787 2.114-.04.176-.045.234-.045.53 0 .294.005.357.043.524.264 1.16 1.332 2.017 2.714 2.173.3.033 1.596.033 1.896 0 1.11-.125 2.064-.727 2.493-1.571.114-.226.169-.372.22-.602.039-.167.044-.23.044-.523 0-.297-.005-.355-.045-.531-.288-1.29-1.539-2.304-3.072-2.497a6.873 6.873 0 0 0-.855-.031zm.645.937a3.283 3.283 0 0 1 1.44.514c.223.148.537.458.671.662.166.251.26.508.303.82.02.143.01.251-.043.482-.08.345-.332.705-.672.957a3.115 3.115 0 0 1-.689.348c-.382.122-.632.144-1.525.138-.582-.006-.686-.01-.853-.042-.57-.107-1.022-.334-1.35-.68-.264-.28-.385-.535-.45-.946-.03-.192.025-.509.137-.776.136-.326.488-.73.836-.963.403-.269.934-.46 1.422-.512.187-.02.586-.02.773-.002zm-5.503-11a1.653 1.653 0 0 0-.683.298C5.617.74 5.173 1.666 4.985 2.819c-.07.436-.119 1.04-.119 1.503 0 .544.064 1.24.155 1.721.02.107.031.202.023.208a8.12 8.12 0 0 1-.187.152 5.324 5.324 0 0 0-.949 1.02 5.49 5.49 0 0 0-.94 2.339 6.625 6.625 0 0 0-.023 1.357c.091.78.325 1.438.727 2.04l.13.195-.037.064c-.269.452-.498 1.105-.605 1.732-.084.496-.095.629-.095 1.294 0 .67.009.803.088 1.266.095.555.288 1.143.503 1.534.071.128.243.393.264.407.007.003-.014.067-.046.141a7.405 7.405 0 0 0-.548 1.873c-.062.417-.071.552-.071.991 0 .56.031.832.148 1.279L3.42 24h1.478l-.05-.091c-.297-.552-.325-1.575-.068-2.597.117-.472.25-.819.498-1.296l.148-.29v-.177c0-.165-.003-.184-.057-.293a.915.915 0 0 0-.194-.25 1.74 1.74 0 0 1-.385-.543c-.424-.92-.506-2.286-.208-3.451.124-.486.329-.918.544-1.154a.787.787 0 0 0 .223-.531c0-.195-.07-.355-.224-.522a3.136 3.136 0 0 1-.817-1.729c-.14-.96.114-2.005.69-2.834.563-.814 1.353-1.336 2.237-1.475.199-.033.57-.028.776.01.226.04.367.028.512-.041.179-.085.268-.19.374-.431.093-.215.165-.333.36-.576.234-.29.46-.489.822-.729.413-.27.884-.467 1.352-.561.17-.035.25-.04.569-.04.319 0 .398.005.569.04a4.07 4.07 0 0 1 1.914.997c.117.109.398.457.488.602.034.057.095.177.132.267.105.241.195.346.374.43.14.068.286.082.503.045.343-.058.607-.053.943.016 1.144.23 2.14 1.173 2.581 2.437.385 1.108.276 2.267-.296 3.153-.097.15-.193.27-.333.419-.301.322-.301.722-.001 1.053.493.539.801 1.866.708 3.036-.062.772-.26 1.463-.533 1.854a2.096 2.096 0 0 1-.224.258.916.916 0 0 0-.194.25c-.054.109-.057.128-.057.293v.178l.148.29c.248.476.38.823.498 1.295.253 1.008.231 2.01-.059 2.581a.845.845 0 0 0-.044.098c0 .006.329.009.732.009h.73l.02-.074.036-.134c.019-.076.057-.3.088-.516.029-.217.029-1.016 0-1.258-.11-.875-.295-1.57-.597-2.226-.032-.074-.053-.138-.046-.141.008-.005.057-.074.108-.152.376-.569.607-1.284.724-2.228.031-.26.031-1.378 0-1.628-.083-.645-.182-1.082-.348-1.525a6.083 6.083 0 0 0-.329-.7l-.038-.064.131-.194c.402-.604.636-1.262.727-2.04a6.625 6.625 0 0 0-.024-1.358 5.512 5.512 0 0 0-.939-2.339 5.325 5.325 0 0 0-.95-1.02 8.097 8.097 0 0 1-.186-.152.692.692 0 0 1 .023-.208c.208-1.087.201-2.443-.017-3.503-.19-.924-.535-1.658-.98-2.082-.354-.338-.716-.482-1.15-.455-.996.059-1.8 1.205-2.116 3.01a6.805 6.805 0 0 0-.097.726c0 .036-.007.066-.015.066a.96.96 0 0 1-.149-.078A4.857 4.857 0 0 0 12 3.03c-.832 0-1.687.243-2.456.698a.958.958 0 0 1-.148.078c-.008 0-.015-.03-.015-.066a6.71 6.71 0 0 0-.097-.725C8.997 1.392 8.337.319 7.46.048a2.096 2.096 0 0 0-.585-.041Zm.293 1.402c.248.197.523.759.682 1.388.03.113.06.244.069.292.007.047.026.152.041.233.067.365.098.76.102 1.24l.002.475-.12.175-.118.178h-.278c-.324 0-.646.041-.954.124l-.238.06c-.033.007-.038-.003-.057-.144a8.438 8.438 0 0 1 .016-2.323c.124-.788.413-1.501.696-1.711.067-.05.079-.049.157.013zm9.825-.012c.17.126.358.46.498.888.28.854.36 2.028.212 3.145-.019.14-.024.151-.057.144l-.238-.06a3.693 3.693 0 0 0-.954-.124h-.278l-.119-.178-.119-.175.002-.474c.004-.669.066-1.19.214-1.772.157-.623.434-1.185.68-1.382.078-.062.09-.063.159-.012z"
        fill="currentColor"
      />
    </svg>
  );
}

// MCP official mark: https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/favicon.svg
// Use the existing host background and currentColor so native/data-URL icons agree.
export function MCPIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="3 3 174 174" fill="none" stroke="currentColor" strokeWidth="11.0667" strokeLinecap="round" className={className} aria-hidden>
      <path d="M23.5996 85.2532L86.2021 22.6507C94.8457 14.0071 108.86 14.0071 117.503 22.6507C126.147 31.2942 126.147 45.3083 117.503 53.9519L70.2254 101.23" />
      <path d="M70.8789 100.578L117.504 53.952C126.148 45.3083 140.163 45.3083 148.806 53.952L149.132 54.278C157.776 62.9216 157.776 76.9357 149.132 85.5792L92.5139 142.198C89.6327 145.079 89.6327 149.75 92.5139 152.631L104.14 164.257" />
      <path d="M101.853 38.3013L55.553 84.6011C46.9094 93.2447 46.9094 107.258 55.553 115.902C64.1966 124.546 78.2106 124.546 86.8543 115.902L133.154 69.6025" />
    </svg>
  );
}

export function AntigravityIcon({ className }: { className?: string }) {
  const uid = useId().replace(/:/g, "");
  const idGreen = `antigravity-green-${uid}`;
  const idRed = `antigravity-red-${uid}`;
  const idYellow = `antigravity-yellow-${uid}`;
  const archD =
    "M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z";
  return (
    <svg
      viewBox="-0.5 -0.5 25 25"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <defs>
        <radialGradient id={idGreen} gradientUnits="userSpaceOnUse" cx="7.2" cy="7.4" r="7.8">
          <stop stopColor="#34C759" />
          <stop offset="1" stopColor="#34C759" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={idRed} gradientUnits="userSpaceOnUse" cx="16.4" cy="6.2" r="7.4">
          <stop stopColor="#F24E42" />
          <stop offset="1" stopColor="#F24E42" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={idYellow} gradientUnits="userSpaceOnUse" cx="11.4" cy="2.0" r="6.4">
          <stop stopColor="#FABC12" />
          <stop offset="1" stopColor="#FABC12" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d={archD} fill="#388BFF" />
      <path d={archD} fill={`url(#${idGreen})`} />
      <path d={archD} fill={`url(#${idRed})`} />
      <path d={archD} fill={`url(#${idYellow})`} />
    </svg>
  );
}

export function CodexIcon({ className }: { className?: string }) {
  const uid = useId().replace(/:/g, "");
  const idCloud = `codex-cloud-${uid}`;
  const idHighlight = `codex-highlight-${uid}`;
  const cloudD =
    "M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457z";
  const promptD =
    "M7.282 8.307a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zM12.728 14.547a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z";
  return (
    <svg
      viewBox="-0.5 -0.5 25 25"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <defs>
        <linearGradient id={idCloud} gradientUnits="userSpaceOnUse" x1="8" y1="1" x2="17" y2="23">
          <stop stopColor="#C4B5FD" />
          <stop offset="0.45" stopColor="#7588FA" />
          <stop offset="1" stopColor="#3531F5" />
        </linearGradient>
        <radialGradient id={idHighlight} gradientUnits="userSpaceOnUse" cx="9.5" cy="4.5" r="9.5">
          <stop stopColor="#DDD6FE" stopOpacity="0.65" />
          <stop offset="1" stopColor="#DDD6FE" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d={cloudD} fill={`url(#${idCloud})`} />
      <path d={cloudD} fill={`url(#${idHighlight})`} />
      <path d={promptD} fill="#FFFFFF" />
    </svg>
  );
}

const brandBackgrounds: Record<string, string> = {
  deepseek: "#4D6BFE",
  gemini: "#FFFFFF",
  openai: "#0D0D0D",
  mcp: "#171717",
  qwen: "#615CED",
  mimo: "#FF6900",
  moonshot: "#010103",
  zhipu: "#2D2D2D",
  openrouter: "#000000",
  buzzhive: "#4F46E5",
  ollama: "#111111",
  claude: "#D97757",
  grok: "#000000",
  "grok-build": "#000000",
  antigravity: "#FFFFFF",
  codex: "#FFFFFF",
  copilot: "#24292F",
  cursor: "#101010",
  opencode: "#211E1E",
  qoder: "#111111",
  "qoder-cn": "#11634A",
};

const brandMarkColorClass: Record<string, string> = {
  gemini: "",
  antigravity: "",
  codex: "",
  copilot: "text-foreground",
  cursor: "text-foreground",
  opencode: "text-foreground",
  qoder: "text-foreground",
  "qoder-cn": "text-[#11634A] dark:text-[#64D7A6]",
  claude: "text-[#D97757]",
  deepseek: "text-[#4D6BFE] dark:text-[#6682FF]",
  qwen: "text-[#615CED] dark:text-[#7D79F7]",
  buzzhive: "text-[#4F46E5] dark:text-[#818CF8]",
  openrouter: "text-[#6834EE] dark:text-[#C8FF00]",
  mimo: "text-white",
  openai: "text-foreground",
  ollama: "text-foreground",
  grok: "text-foreground",
  "grok-build": "text-foreground",
  zhipu: "text-foreground",
  moonshot: "text-foreground",
  mcp: "text-foreground",
};

const markSizeClassByToken: Record<IdentityIconSize, string> = {
  xs: "size-5",
  sm: "size-6",
  md: "size-8",
  lg: "size-9",
  xl: "size-12",
  "2xl": "size-14",
  hero: "size-16",
};

const buzzBackground = "radial-gradient(circle at 28% 20%, rgba(255,255,255,.34), transparent 58%), linear-gradient(132deg, #7c3aed 0%, #4f46e5 52%, #2563eb 100%)";

function normalizeBrandName(name: string) {
  switch (name.toLowerCase()) {
    case "google":
      return "gemini";
    case "kimi":
      return "moonshot";
    case "glm":
      return "zhipu";
    case "local":
      return "ollama";
    case "anthropic":
      return "claude";
    case "xai":
      return "grok";
    default:
      return name.toLowerCase();
  }
}

export function brandIconName(name: string) {
  const normalizedName = normalizeBrandName(name);
  return brandBackgrounds[normalizedName] ? normalizedName : "";
}

// Widgets reuse the host artwork as an image, never provider configuration or URLs.
export function brandIconDataURL(name: string) {
  const brand = brandIconName(name);
  const svg = renderToStaticMarkup(<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" style={{ color: "white" }}>
    <rect width="40" height="40" rx="20" fill={brandBackgrounds[brand] || "#606060"} />
    {brand ? <svg x="7" y="7" width="26" height="26"><BrandMark name={brand} /></svg> : <text x="20" y="26" textAnchor="middle" fill="white" fontSize="18" fontFamily="system-ui">{brandInitial(name)}</text>}
  </svg>);
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

function BrandMark({ name, className }: { name: string; className?: string }) {
  switch (normalizeBrandName(name)) {
    case "copilot":
      return <CopilotIcon className={className} />;
    case "cursor":
    case "grok-build":
      return <GrokBuildIcon className={className} />;
    case "opencode":
      return <OpenCodeIcon className={className} />;
    case "qoder":
    case "qoder-cn":
      return <QoderIcon className={className} />;
    case "mcp":
      return <MCPIcon className={className} />;
    case "deepseek":
      return <DeepSeekIcon className={className} />;
    case "gemini":
      return <GeminiIcon className={className} />;
    case "openai":
      return <OpenAIIcon className={className} />;
    case "qwen":
      return <QwenIcon className={className} />;
    case "mimo":
      return <MimoIcon className={className} />;
    case "moonshot":
      return <MoonshotIcon className={className} />;
    case "zhipu":
      return <ZhipuIcon className={className} />;
    case "openrouter":
      return <OpenRouterIcon className={className} />;
    case "buzzhive":
      return <BuzzIcon className={className} />;
    case "ollama":
      return <OllamaIcon className={className} />;
    case "claude":
      return <ClaudeIcon className={className} />;
    case "grok":
      return <GrokIcon className={className} />;
    case "antigravity":
      return <AntigravityIcon className={className} />;
    case "codex":
      return <CodexIcon className={className} />;
    default:
      return null;
  }
}

// 名称 → 品牌图标映射:profile 名或 preset id 命中即显示,未命中显示首字母
export function BrandIcon({
  name,
  className,
  iconClassName,
  radius = "auto",
  size = "md",
  shape = "rounded",
  variant = "badge",
}: {
  name: string;
  className?: string;
  iconClassName?: string;
  radius?: IdentityIconRadius;
  size?: IdentityIconSize;
  shape?: IdentityIconShape;
  variant?: "badge" | "mark";
}) {
  const knownBrandName = brandIconName(name);

  if (!knownBrandName) {
    return (
      <IdentityIcon
        className={cn("border border-border/70 bg-transparent text-muted-foreground shadow-none", className)}
        radius={variant === "mark" && radius === "auto" ? "sm" : radius}
        shape={variant === "mark" ? "rounded" : shape}
        size={size}
      >
        <span className={cn("grid size-full place-items-center font-medium leading-none", brandInitialTextClass(size), iconClassName)}>
          {brandInitial(name)}
        </span>
      </IdentityIcon>
    );
  }

  const normalizedName = knownBrandName;

  if (variant === "mark") {
    if (normalizedName === "mimo") {
      return (
        <span
          data-brand-icon={normalizedName}
          className={cn(
            "inline-grid aspect-square shrink-0 place-items-center overflow-hidden rounded-[22%] bg-[#FF6900] text-white",
            markSizeClassByToken[size],
            className,
          )}
        >
          <span className="grid size-full place-items-center p-[7%]">
            <BrandMark className={cn("block size-full", iconClassName)} name={normalizedName} />
          </span>
        </span>
      );
    }

    return (
      <span
        data-brand-icon={normalizedName}
        className={cn(
          "inline-grid aspect-square shrink-0 place-items-center",
          markSizeClassByToken[size],
          brandMarkColorClass[normalizedName],
          className,
        )}
      >
        <BrandMark className={cn("block size-full", iconClassName)} name={normalizedName} />
      </span>
    );
  }

  const isOpenRouter = normalizedName === "openrouter";
  const lightBackground =
    normalizedName === "gemini" ||
    normalizedName === "grok-build" ||
    normalizedName === "ollama" ||
    normalizedName === "antigravity" ||
    normalizedName === "codex";
  const style: CSSProperties | undefined =
    normalizedName === "buzzhive"
      ? { backgroundImage: buzzBackground }
      : isOpenRouter
        ? undefined
        : lightBackground
          ? undefined
          : { backgroundColor: brandBackgrounds[normalizedName] };

  return (
    <IdentityIcon
      className={cn(
        isOpenRouter
          ? "bg-white text-[#6834EE] shadow-[inset_0_0_0_1px_var(--border)] dark:bg-[#02090B] dark:text-[#C8FF00] dark:shadow-none"
          : lightBackground
            ? "bg-white text-black shadow-[inset_0_0_0_1px_var(--border)]"
            : "text-white",
        className,
      )}
      radius={radius}
      shape={shape}
      size={size}
      style={style}
    >
      <span data-brand-icon={normalizedName} className="grid size-full place-items-center p-[17%]">
        <BrandMark
          className={cn("block size-full", iconClassName)}
          name={normalizedName}
        />
      </span>
    </IdentityIcon>
  );
}

function brandInitial(name: string) {
  return Array.from(name.trim())[0]?.toLocaleUpperCase() || "?";
}

function brandInitialTextClass(size: IdentityIconSize) {
  switch (size) {
    case "xs":
      return "text-[9px]";
    case "sm":
      return "text-[10px]";
    case "lg":
      return "text-sm";
    case "xl":
      return "text-lg";
    case "2xl":
      return "text-xl";
    case "hero":
      return "text-2xl";
    case "md":
    default:
      return "text-xs";
  }
}
