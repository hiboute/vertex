// vertex-brand, Client half: the Vertex brand in dsh's Web client,
// without touching an installed @deepseek-ai file. The bundle's patch turns
// off dsh's own brand row (ui-brand-official), so this plugin occupies its
// slots:
//   sidebar.brand.mark            the mark at the top of the left sidebar (and
//                                 on the collapsed rail)
//   sidebar.brand.name            the "vertex" wordmark
//   conversation.hero.brand.mark  the mark above "new session" (was the
//                                 animated whale)
// and says "Vertex" where dsh's own text says "DeepSeek Harness":
//   - the window title (ui-layout sets document.title to its built-in product
//     name; the setter on `document` swaps that name);
//   - dsh's translated strings and plugin titles and descriptions,
//     "DeepSeek Harness" and the short "Harness" (Settings welcome, plugin install warning,
//     onboarding, Office preview, computer use): the locale registry has no
//     override for another plugin's dictionary, so the registry's lookup is
//     wrapped and rewrites the name in the dictionary text it returns
//     (before parameters are filled in, so a session title or file name that
//     says "DeepSeek Harness" stays as it is).
// Paths traced from brand/logo source PNG (vertex-harness-assets.zip); all
// fill with currentColor so they follow dsh's light and dark themes.
window.__ModuleLoader__.load({
	id: "@local/vertex-brand",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		const { jsx, jsxs } = require("react/jsx-runtime");
		const MARK = "M161.5 220.16C157.7 219.02 154.93 216.49 152.01 211.5C151.01 209.78 149.31 206.97 148.25 205.25C147.18 203.53 145.76 201.19 145.09 200.04C144.42 198.89 143.68 197.85 143.44 197.72C143 197.48 134.99 198.07 134.5 198.38C134.37 198.45 132.83 198.62 131.07 198.75C129.31 198.88 125.79 199.15 123.25 199.36C112.64 200.24 97.35 199.72 83.38 198C64.05 195.62 46.12 189.7 32.67 181.26C28.19 178.45 24.88 175.85 21.5 172.5C15.52 166.56 11.5 159.93 9.74 153.09C8.98 150.16 8.21 144.11 8.39 142.5C8.68 139.85 9.3 135.62 9.44 135.4C9.52 135.27 9.72 134.54 9.9 133.77C10.99 128.99 14.49 122.37 19.08 116.43C21.6 113.17 28.93 106.11 32.89 103.12C36.43 100.46 43.16 96.06 47.56 93.54C55.31 89.09 63.63 85.21 64.6 85.58C65.35 85.87 65.03 86.68 63.81 87.56C58.77 91.2 51.13 98.38 47.51 102.88C45.19 105.76 42.73 109.17 41.89 110.66C41.67 111.06 41.29 111.67 41.05 112.04C40.09 113.53 39.06 115.41 38.88 116C38.77 116.34 38.6 116.74 38.5 116.88C38.32 117.11 37.53 119.09 36.49 121.88C34.98 125.97 34.2 130.09 34.06 134.81C33.97 137.6 34.04 138.91 34.34 140.19C34.55 141.12 34.8 142.38 34.9 143C35.6 147.68 39.01 154.58 43.19 159.75C52.49 171.25 69.46 180.69 90.66 186.15C96.89 187.75 104.18 189.37 106.38 189.63C107.06 189.71 108.53 189.94 109.62 190.14C112.25 190.62 117.32 191.13 125.62 191.78C144.07 193.21 167.36 191.71 180.62 188.22C185.49 186.94 190.47 185.46 191.57 184.95C192.5 184.53 192.83 184.48 193.06 184.71C193.3 184.95 193.28 185.16 192.95 185.7C192.72 186.07 191.89 187.5 191.1 188.88C186.23 197.37 183.01 202.9 178.73 210.09C174.54 217.14 172.82 218.84 168.61 220.12C166.05 220.9 164.03 220.91 161.5 220.16ZM136.18 184.14C135.87 183.81 135.23 182.77 134.75 181.83C133.94 180.26 131.98 176.77 131.03 175.21C130.21 173.87 128.93 171.63 128.2 170.27C127.79 169.5 127.04 168.17 126.54 167.31C126.03 166.44 125.45 165.43 125.24 165.06C125.03 164.68 124.47 163.75 123.99 162.99C123.52 162.22 122.99 161.38 122.82 161.11C122.18 160.06 119.75 155.78 118.87 154.12C118.35 153.16 117.72 152.08 117.47 151.71C117.21 151.35 117 150.99 117 150.92C117 150.85 116.43 149.86 115.72 148.73C115.02 147.6 114.16 146.16 113.81 145.53C112.28 142.75 106.62 132.97 105.63 131.38C104.49 129.54 100.9 123.5 100.24 122.31C99.72 121.37 97.74 117.91 97.12 116.88C96.85 116.42 95.95 114.89 95.12 113.47C94.3 112.06 93.38 110.51 93.08 110.02C92.77 109.53 92.13 108.45 91.64 107.62C91.15 106.8 90.5 105.71 90.19 105.2C89.27 103.69 87.16 100.16 86.86 99.62C86.7 99.35 86.36 98.77 86.1 98.33C85.84 97.89 84.72 95.99 83.62 94.1C81.2 89.94 81.3 90.11 79 86.25C77.97 84.53 77.01 82.9 76.85 82.62C75.74 80.67 70 71.07 69.04 69.57C68.01 67.96 66.16 64.93 65.86 64.38C65.53 63.76 65.2 63.23 63.4 60.43C61.39 57.3 61.23 55.08 62.95 54.24C64.02 53.72 110.03 53.89 112.12 54.41C115.35 55.23 117.54 57.09 119.19 60.41C120.28 62.63 121.55 64.99 123.6 68.59C124.37 69.95 125 71.11 125 71.17C125 71.22 127.1 74.94 129.66 79.44C132.23 83.93 134.59 88.12 134.92 88.74C135.25 89.37 135.62 90.04 135.74 90.25C137.43 93.05 140.33 98.11 141.71 100.66C142.66 102.43 144.38 105.45 145.51 107.38C149.05 113.4 151.25 117.22 151.25 117.38C151.25 117.46 151.46 117.83 151.72 118.2C152.39 119.15 157.52 127.97 159.25 131.12C162.27 136.64 163.25 138.39 164.51 140.5C165.87 142.78 166.97 144.75 168.2 147.16C169.14 148.99 169.53 148.71 171.87 144.59C174.75 139.51 177.89 134.09 183.72 124.12C191.72 110.44 198.24 99.19 202.19 92.25C205.36 86.67 206.04 85.65 207.6 84.1C209.55 82.16 211.06 81.41 213.88 80.97C214.74 80.83 220.89 80.76 228.13 80.8C240.45 80.87 240.91 80.89 242 81.4C244.43 82.52 246.38 85.15 247.12 88.31C247.7 90.77 247.61 92.3 246.79 93.95C246 95.54 237.73 109.65 234.74 114.5C233.68 116.22 231.43 119.99 229.74 122.88C228.05 125.76 226.2 128.86 225.63 129.75C225.06 130.64 224.14 132.22 223.58 133.25C223.01 134.28 220.77 138.13 218.59 141.8C216.41 145.47 213.71 150.03 212.6 151.93C211.49 153.82 208.44 158.97 205.83 163.38C203.22 167.78 200.67 172.18 200.15 173.17C199.63 174.15 199 175.15 198.74 175.38C197.91 176.14 187.7 179.31 181.59 180.71C170.36 183.3 156.3 184.75 142.55 184.75L136.73 184.75L136.18 184.14ZM270.64 100.44C270.43 100.14 270.25 99.69 270.25 99.44C270.25 99.2 269.91 97.45 269.49 95.56C265.94 79.54 261.2 72.41 251.42 68.39C247.49 66.78 240.38 64.78 236.65 64.24C233.92 63.85 234.14 62.46 236.98 62.17C238.85 61.97 243.27 60.97 246.62 59.98C256.51 57.06 261.29 53.62 264.61 47.03C265.86 44.56 267.42 40.02 268.08 37C269.34 31.22 270.33 27.3 270.64 26.81C271.05 26.2 271.8 26.07 272.18 26.56C272.31 26.73 272.73 28.39 273.12 30.25C275.08 39.67 276.15 43.23 278.16 47C280.93 52.23 283.42 54.61 288.62 57.01C292.72 58.91 299.18 60.85 305.12 61.98C307.82 62.5 307.75 62.47 307.75 63.12C307.75 63.6 307.59 63.77 307.06 63.87C302.39 64.77 295.52 66.74 292 68.18C283.98 71.49 280.63 74.51 277.38 81.38C275.41 85.55 273.67 91.41 272.63 97.38C272.39 98.75 272.1 100.13 271.98 100.44C271.7 101.15 271.14 101.16 270.64 100.44Z";
		const WORD = "M170.25 194.89C162.87 193.88 156.4 191.96 150.76 189.13C141.54 184.5 134.52 177.71 129.86 168.9C129.12 167.51 128.33 165.86 128.11 165.25C124.84 156.35 124.34 154.2 123.72 146.42C123.48 143.37 123.48 141.79 123.7 139.54C123.86 137.94 124.05 135.72 124.13 134.62C124.64 127.83 128.22 117.09 131.88 111.38C136.76 103.76 144.71 96.77 153.26 92.56C157.08 90.68 162.97 88.69 167.62 87.71C170.77 87.04 171.74 86.95 177.12 86.83C186.56 86.62 191.6 87.38 199.5 90.23C210 94.02 219.45 101.53 224.44 110.07C229.24 118.28 231.49 126.1 232.04 136.45C232.36 142.53 232.24 143.81 231.21 145.36C229.84 147.42 233.74 147.25 189.03 147.25C167.04 147.25 148.86 147.32 148.65 147.4C147.35 147.9 149.32 155.32 152.01 160.07C155.11 165.53 159.37 169.47 165.07 172.11C169.54 174.19 172.97 174.96 178.62 175.17C185.19 175.41 190.4 174.47 195.34 172.16C199.64 170.15 202.57 167.84 206 163.77C207.19 162.35 208.38 161.17 208.72 161.09C209.35 160.92 210.76 161.42 214.12 163.01C221.78 166.63 225.94 168.75 226.38 169.24C227.02 169.97 226.99 171.8 226.3 173.15C225.08 175.54 221.66 179.49 218.08 182.63C214.18 186.05 207.94 189.73 203.03 191.51C199.92 192.63 194.04 194.16 191 194.63C187.42 195.18 173.63 195.36 170.25 194.89ZM374.97 195.01C365.57 194.09 356.69 190.31 351.2 184.9C348.34 182.08 345.66 177.92 343.69 173.25C343.23 172.16 342.2 168.48 341.66 166C340.73 161.76 340.62 158.33 340.62 133.29L340.62 108.96L340.03 108.48C339.61 108.13 339.05 108 338 108C336.35 108 335.81 107.63 336.35 106.86C336.53 106.59 337.64 104.18 338.81 101.5C340.85 96.85 341.52 94.81 342.03 91.75C342.16 90.99 342.43 89.64 342.63 88.75C342.83 87.86 343.61 84.31 344.36 80.88C346.27 72.19 346.4 71.6 346.97 69.62C348.64 63.79 350.44 60.41 353.17 58.02C355.32 56.11 355.95 55.9 359.7 55.79C363.45 55.69 364.09 55.85 365.25 57.16L366 58.02L366 72.9C366 82.68 366.09 87.95 366.26 88.27C366.51 88.74 366.96 88.75 383.2 88.75C399.48 88.75 399.89 88.76 400.7 89.26C402.2 90.17 402.28 90.69 402.2 98.88L402.12 106.22L401.38 107.01C400.96 107.44 400.4 107.92 400.12 108.08C399.76 108.28 395.04 108.34 382.88 108.28C368.98 108.22 366.05 108.27 365.67 108.55C365.23 108.88 365.21 109.95 365.24 132.99C365.26 146.24 365.32 157.16 365.38 157.26C365.45 157.36 365.62 158.33 365.76 159.41C366.73 166.67 371.18 171.84 378.13 173.76C382.37 174.94 389.41 174.65 394.74 173.07C400.18 171.47 400.33 171.48 401.37 173.69C401.94 174.9 402.07 175.61 402.26 178.61C402.39 180.54 402.56 183.09 402.65 184.27C402.88 187.15 402.24 189.18 400.52 191.08C399.54 192.16 397.93 192.85 394 193.87C390.08 194.89 379.93 195.49 374.97 195.01ZM461.88 195.07C458.37 194.74 452.53 193.49 448.5 192.2C442.73 190.36 435.95 186.74 431.83 183.3C427.23 179.46 422.23 173.44 419.87 168.9C415.07 159.66 412.54 147.63 413.48 138.51C414.12 132.25 414.29 131.04 414.8 128.88C415.38 126.41 417.21 120.46 417.88 118.88C421.03 111.41 426.63 104.06 433.12 98.87C440.11 93.28 448.62 89.43 458.12 87.58C460.81 87.06 462.36 86.92 467.05 86.82C470.52 86.74 473.78 86.8 475.46 86.97C479.35 87.38 485.05 88.67 488.38 89.88C489.34 90.24 490.47 90.63 490.89 90.76C492.26 91.18 497.65 93.96 499.57 95.23C503.18 97.62 508.58 102.4 510.74 105.12C515.41 110.98 519.02 118.29 520.62 125.11C521.69 129.65 522.05 132.69 522.18 138.2C522.32 144.15 522.17 145.02 520.73 146.39L519.97 147.12L479.17 147.25L438.38 147.38L438.3 148.51C438.16 150.69 439.53 155.57 441.26 159.06C443.12 162.8 447.25 167.51 450.73 169.84C458.6 175.12 470.44 176.65 481 173.75C486.64 172.2 493.88 167.16 497.62 162.17C498.73 160.69 499.31 160.49 500.98 161C502.14 161.36 509.47 164.86 513.12 166.8C515.26 167.94 517 169.27 517.15 169.89C517.42 170.97 517.02 172.53 516.07 174.09C513.91 177.65 509.4 182.21 504.75 185.53C502.21 187.34 495.52 190.68 492.03 191.87C487.04 193.57 482.26 194.56 476.9 194.99C473.9 195.23 464.13 195.29 461.88 195.07ZM57.12 194.13C52.47 192.94 49.05 191.08 46.24 188.2C44.37 186.29 42.31 183.36 41.52 181.5C41.2 180.74 40.73 179.66 40.47 179.1C40.21 178.53 40 177.94 40 177.79C40 177.64 39.78 177.03 39.51 176.44C39.25 175.86 38.56 174.14 37.99 172.62C36.53 168.77 35.67 166.63 34.05 162.75C33.5 161.44 32.53 159.03 31.89 157.38C31.25 155.72 30.62 154.15 30.5 153.88C30.38 153.6 29.99 152.64 29.62 151.75C28.91 150.01 28.65 149.41 27.65 147.2C27.29 146.42 27 145.71 27 145.62C27 145.52 26.84 145.1 26.63 144.66C26.21 143.75 22.6 134.83 22.09 133.43C21.9 132.92 21.64 132.3 21.51 132.06C21.23 131.54 20.29 129.27 19.37 126.89C19 125.93 18.54 124.81 18.36 124.39C18.18 123.97 17.73 122.84 17.36 121.89C16.99 120.93 16.55 119.81 16.37 119.39C16.19 118.97 15.75 117.89 15.38 117C15.01 116.11 14.56 115.04 14.38 114.62C14.2 114.21 13.81 113.28 13.53 112.56C13.24 111.84 12.76 110.66 12.47 109.94C12.18 109.22 11.74 108.12 11.5 107.5C10.75 105.59 9.96 103.66 9.62 102.88C9.43 102.46 8.93 101.28 8.5 100.25C8.08 99.22 7.58 98.09 7.39 97.75C6.76 96.57 6.49 94.59 6.77 93.27C6.98 92.29 7.28 91.81 8.26 90.89L9.48 89.75L19.55 89.75C29.16 89.75 29.66 89.77 30.44 90.25C31.35 90.8 32.08 91.87 32.59 93.38C33.29 95.43 33.56 96.19 34.54 98.88C35.1 100.39 35.76 102.19 36.01 102.88C37.53 107.09 38.62 110.08 39.16 111.5C39.5 112.39 39.88 113.46 40.01 113.88C40.14 114.29 40.35 114.85 40.49 115.12C40.63 115.4 40.92 116.13 41.14 116.75C41.36 117.37 41.75 118.44 42.01 119.12C42.26 119.81 42.92 121.61 43.47 123.12C44.02 124.64 44.71 126.49 45 127.25C45.5 128.53 45.92 129.64 46.85 132.12C47.05 132.68 47.52 133.91 47.89 134.88C48.25 135.84 48.76 137.19 49.01 137.88C49.26 138.56 49.71 139.74 50 140.5C50.57 141.97 51.21 143.68 51.85 145.5C52.07 146.12 52.37 146.82 52.5 147.06C52.64 147.3 52.9 147.92 53.09 148.43C55.46 154.98 57.17 159.5 58.52 162.81C59.57 165.39 59.97 166.42 60.35 167.5C61.27 170.09 62.41 171.01 63.92 170.37C64.86 169.98 65.61 168.44 67.85 162.29C68.74 159.86 69.77 157.14 70.13 156.25C70.49 155.36 71.34 153.11 72.03 151.25C73.17 148.14 74.36 145.05 75.49 142.25C75.74 141.63 76.26 140.28 76.63 139.25C77.01 138.22 77.68 136.42 78.12 135.25C78.94 133.1 79.92 130.46 80.79 128.07C81.73 125.48 82.26 124.07 83.63 120.5C87.15 111.33 87.56 110.22 89.79 104.07C90.08 103.27 90.45 102.23 90.63 101.75C91.12 100.37 92.95 95.55 93.71 93.65C94.24 92.31 94.66 91.69 95.6 90.9L96.8 89.88L106.92 89.8L117.05 89.73L118.15 90.83L119.25 91.93L119.25 94.03C119.25 95.44 119.12 96.37 118.85 96.88C118.64 97.29 118.11 98.53 117.69 99.62C117.26 100.72 116.83 101.74 116.73 101.88C116.51 102.19 110.25 117.91 110.25 118.16C110.25 118.26 110.03 118.8 109.77 119.36C109.36 120.23 107.06 125.56 105.49 129.25C105.23 129.87 104.05 132.84 102.86 135.85C101.68 138.86 100.61 141.5 100.48 141.72C100.28 142.08 99.49 143.99 97.95 147.88C97.67 148.56 97.08 150.14 96.62 151.38C95.88 153.38 95.17 155.14 94.49 156.62C94.14 157.38 90.49 166.48 90.07 167.62C89.87 168.17 89.63 168.73 89.53 168.87C89.43 169.01 89.05 169.91 88.69 170.88C87.34 174.45 86.69 176.1 86.48 176.48C86.36 176.7 85.92 177.72 85.49 178.75C83.18 184.38 79.32 189.14 75.12 191.54C73.01 192.74 69.37 194.05 66.89 194.49C64.27 194.95 59.66 194.78 57.12 194.13ZM248.6 191.4L247.75 190.55L247.76 165.34C247.77 137.56 247.85 135.49 249.18 130.12C249.39 129.3 249.7 128.01 249.89 127.25C252.08 118.16 258.34 107.85 265.53 101.5C267.93 99.39 270.62 97.37 272.38 96.37C273.06 95.98 273.79 95.53 274 95.36C274.57 94.91 277.6 93.35 280.12 92.21C288.62 88.38 298.63 86.46 308 86.86C311.75 87.02 316.67 87.66 319.5 88.36C320.26 88.55 321.29 88.77 321.81 88.86C322.32 88.95 323.08 89.31 323.51 89.67C324.25 90.29 324.28 90.39 324.11 91.6C323.93 92.97 323.2 95.43 321.85 99.28C321.38 100.6 321 101.77 321 101.87C321 102.44 318.6 107.48 318.05 108.06C317.29 108.88 316.44 108.94 314 108.35C303.65 105.88 293.39 107.68 285.38 113.38C281.44 116.18 277.02 122.01 275.15 126.88C274.78 127.84 274.37 128.88 274.24 129.19C273.95 129.9 273.36 132.44 272.82 135.35C272.44 137.37 272.38 140.6 272.26 163.92L272.12 190.21L271.5 190.88C270.21 192.26 270.33 192.25 259.49 192.25L249.45 192.25L248.6 191.4ZM532.88 192.01C532.6 191.9 532.09 191.5 531.75 191.13C531.22 190.56 531.11 190.18 531.04 188.47C530.95 186.65 531.01 186.33 531.71 184.92C532.48 183.36 535.01 180.11 540.12 174.1C541.65 172.3 543.85 169.61 545.01 168.13C547.03 165.55 551.7 159.72 559.33 150.21C561.28 147.79 563.97 144.39 565.32 142.67L567.76 139.53L565.94 137.17C564.94 135.88 562.27 132.52 560.01 129.72C557.74 126.92 554.54 122.94 552.89 120.88C551.25 118.81 548.77 115.77 547.39 114.11C546.01 112.45 543.36 109.25 541.5 107C539.64 104.75 537.02 101.67 535.67 100.14C532.64 96.74 532.25 96.03 532.25 93.92C532.25 92.68 532.37 92.14 532.81 91.49C533.98 89.76 533.86 89.78 544.52 89.6C555.09 89.42 556.44 89.53 558.12 90.69C558.72 91.11 560.59 93.33 562.75 96.18C566.08 100.58 569.16 104.61 574.34 111.33C575.42 112.73 576.98 114.78 577.81 115.88C581.23 120.44 583.81 123.5 584.24 123.5C584.49 123.5 585 123.03 585.38 122.44C585.77 121.85 587.28 119.86 588.74 118C592.08 113.75 596.38 108.23 598.38 105.62C599.22 104.53 601.23 101.94 602.84 99.88C604.46 97.81 606.59 95.08 607.58 93.8C608.62 92.45 609.9 91.13 610.62 90.64L611.88 89.79L622.01 89.62C628.96 89.51 632.46 89.54 633.15 89.72C633.71 89.87 634.52 90.38 635.01 90.88C635.82 91.72 635.88 91.89 635.96 93.72L636.05 95.67L634.85 97.15C634.19 97.96 632.46 99.96 631.01 101.6C628.22 104.75 625.61 107.92 612.83 123.7C599.38 140.31 600.1 139.38 600.43 139.81C600.56 139.98 602.69 142.66 605.15 145.75C607.61 148.84 610.3 152.24 611.12 153.29C611.95 154.35 614.82 157.88 617.5 161.14C620.18 164.4 623.04 167.93 623.85 168.97C624.67 170.02 626.14 171.83 627.12 173C630.84 177.42 635.71 183.67 636.22 184.68C637.15 186.52 636.82 189.08 635.45 190.64C634 192.29 634.31 192.25 623.22 192.25L613.17 192.25L612.09 191.62C611.23 191.11 609.72 189.27 604.76 182.68C591.03 164.41 584.37 156 583.67 156.01C583.02 156.02 581.1 158.38 571.38 171.12C569.81 173.19 567.55 176.11 566.36 177.62C565.18 179.14 562.41 182.76 560.22 185.68C557.19 189.71 555.97 191.14 555.16 191.62L554.08 192.25L543.73 192.23C538.03 192.23 533.15 192.13 532.88 192.01ZM206.94 130.37C207.42 130.21 207.32 129.3 206.47 126.35C205.57 123.21 204.66 121.08 203.4 119.18C198.8 112.25 191.22 107.65 182.95 106.76C173.04 105.7 165.31 107.94 158.52 113.85C154.78 117.1 151.65 121.88 150.12 126.66C149.44 128.77 149.25 129.7 149.43 129.98C149.6 130.25 150.2 130.42 151.28 130.51C153.13 130.66 206.47 130.53 206.94 130.37ZM497.03 130.36C497.66 129.96 496.22 124.44 494.69 121.38C491.23 114.47 485.19 109.6 477.5 107.53C472.18 106.09 463.96 106.18 459.12 107.72C453.89 109.39 448.83 112.75 445.34 116.88C443.89 118.59 441.84 121.79 441.02 123.62C440.21 125.43 439.21 128.98 439.3 129.73C439.37 130.33 439.48 130.38 441 130.51C443.37 130.7 496.7 130.56 497.03 130.36Z";
		// The mark's box is 308 x 203; `size` is the width the host asks for.
		function DefaultMark({ size = 24, className }) {
			return jsx("svg", { width: size, height: size * 203 / 308, className, viewBox: "4 22 308 203", fill: "currentColor", "aria-hidden": "true",
				children: jsx("path", { d: MARK, fillRule: "evenodd" }) });
		}
		function DefaultName() {
			const h = 17;
			return jsx("svg", { width: h * 639 / 158, height: h, viewBox: "363 52 639 158", fill: "currentColor", "aria-label": "Vertex", role: "img", style: { display: "block" },
				children: jsx("path", { d: WORD, transform: "translate(360 0)", fillRule: "evenodd" }) });
		}
		// The server's brand (Vertex Server, gate/brand.mjs): pictures and a name
		// an admin set in Settings > Brand. GET /__harness/api/brand answers
		// them; on a plain `dsh web` it does not exist and Vertex's own stay.
		// Settings > Brand sends "vertex-brand:changed" with the new answer.
		const React = require("react");
		let snapshot = { brand: null, dark: false };
		const listeners = new Set();
		const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
		const update = (patch) => { snapshot = { ...snapshot, ...patch }; for (const listener of listeners) listener(); };
		const useBrand = () => React.useSyncExternalStore(subscribe, () => snapshot);
		// dsh's theme sets the page's color-scheme (ui-layout theme-presenter).
		const isDark = () => (document.documentElement.style.colorScheme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
		// The admin's picture for a slot in this theme, or null for Vertex's own.
		function customUrl(brand, dark, slot) {
			const images = brand?.images;
			if (!images?.[slot]) return null;
			const night = images[slot + "-dark"];
			if (dark && night && (night.custom || images[slot].custom)) return night.url;
			return images[slot].custom ? images[slot].url : null;
		}
		const BrandImage = ({ src, height, maxWidth, className, alt }) => jsx("img", { src, alt: alt ?? "", className, draggable: false,
			style: { display: "block", height, width: "auto", maxWidth, objectFit: "contain" } });
		function VertexMark({ size = 24, className }) {
			const { brand, dark } = useBrand();
			const src = customUrl(brand, dark, "mark");
			return src ? jsx(BrandImage, { src, height: Math.round(size * 0.85), maxWidth: size * 1.5, className }) : jsx(DefaultMark, { size, className });
		}
		function VertexName() {
			const { brand, dark } = useBrand();
			const src = customUrl(brand, dark, "wordmark");
			return src ? jsx(BrandImage, { src, height: 17, maxWidth: 150, alt: brand.name }) : jsx(DefaultName, {});
		}
		function HeroMark({ size = 34, className }) {
			return jsx(VertexMark, { size: Math.round(size * 1.25), className });
		}
		const FROM = "DeepSeek Harness";
		const DEFAULT_NAME = "Vertex";
		const productName = () => snapshot.brand?.name || DEFAULT_NAME;
		// dsh's strings also say the short "Harness" alone ("restart Harness",
		// "This Harness did not report ..."): the whole word, capitalised. The
		// "Harness adapter" plugin keeps its name (a fine-tuning term).
		const SHORT = /(?<![\w-])Harness(?![\w-]| adapters?\b)/g;
		const rebrand = (text) => typeof text === "string" && text.includes("Harness") ? text.replaceAll(FROM, productName()).replace(SHORT, productName()) : text;
		// ui-layout's title is its product name alone, or the session title, an
		// em dash (U+2014) and the product name.
		function titleOf(value) {
			const text = String(value);
			if (text === FROM) return productName();
			return text.endsWith(" \u2014 " + FROM) ? text.slice(0, -FROM.length) + productName() : text;
		}
		function brandTitle() {
			const native = Object.getOwnPropertyDescriptor(Document.prototype, "title");
			if (!native?.get || !native.set) {
				console.warn("vertex-brand: document.title has no accessor; the window title keeps dsh's name");
				return () => {};
			}
			Object.defineProperty(document, "title", {
				configurable: true,
				get() { return native.get.call(this); },
				set(value) { native.set.call(this, titleOf(value)); }
			});
			document.title = native.get.call(document);
			return () => { delete document.title; };
		}
		// Wrap one method of the locale service so the text it returns is renamed.
		function wrapMethod(locale, method) {
			const original = locale[method];
			if (typeof original !== "function") {
				console.warn(`vertex-brand: the locale service has no ${method}; that text keeps dsh's name`);
				return () => {};
			}
			const own = Object.hasOwn(locale, method);
			const wrapped = function (...args) { return rebrand(original.apply(this, args)); };
			locale[method] = wrapped;
			return () => {
				if (locale[method] !== wrapped) return;
				if (own) locale[method] = original;
				else delete locale[method];
			};
		}
		// `lookup`: dsh's own dictionaries. `resolveText`: the titles and
		// descriptions plugins give in their package metadata (Plugins page,
		// Discover, model and connector pickers).
		function brandStrings(locale) {
			const undo = [wrapMethod(locale, "lookup"), wrapMethod(locale, "resolveText")];
			return () => { for (const fn of undo) fn(); };
		}
		// Follow dsh's theme, and read the server's brand once (then on each change in Settings > Brand).
		function followBrand(locale) {
			let stopped = false;
			let shown = DEFAULT_NAME;
			let unregister = () => {};
			// The admin's colors and fonts (gate/brand.mjs `css`): one stylesheet, replaced on each change.
			let style = null;
			const take = (brand) => {
				if (stopped || !brand || typeof brand !== "object" || !brand.images) return;
				update({ brand });
				const css = typeof brand.css === "string" ? brand.css : "";
				if (css && !style) { style = document.createElement("style"); style.dataset.vertexBrand = ""; document.head.append(style); }
				if (style) style.textContent = css;
				const name = productName();
				if (name !== shown) {
					// The window title already says the old name; strings re-render on a locale change.
					const title = document.title;
					if (title === shown) document.title = name;
					else if (title.endsWith(" \u2014 " + shown)) document.title = title.slice(0, -shown.length) + name;
					shown = name;
					unregister();
					try { unregister = locale.register("vertex-brand-name", "en", { name }); } catch (error) { console.warn("vertex-brand: could not refresh the strings", error); }
				}
			};
			fetch("/__harness/api/brand", { credentials: "same-origin", headers: { accept: "application/json" } })
				.then((response) => response.ok && /json/.test(response.headers.get("content-type") ?? "") ? response.json() : null)
				.then(take, () => {});
			const changed = (event) => take(event.detail);
			addEventListener("vertex-brand:changed", changed);
			const observer = new MutationObserver(() => { if (isDark() !== snapshot.dark) update({ dark: isDark() }); });
			observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
			const media = matchMedia("(prefers-color-scheme: dark)");
			const onMedia = () => update({ dark: isDark() });
			media.addEventListener("change", onMedia);
			update({ dark: isDark() });
			return () => { stopped = true; style?.remove(); unregister(); removeEventListener("vertex-brand:changed", changed); observer.disconnect(); media.removeEventListener("change", onMedia); };
		}
		const inject = ["slots", "locale"];
		function apply(ctx) {
			ctx.effect(() => followBrand(ctx.locale), "vertex-brand: server brand");
			ctx.effect(() => brandTitle(), "vertex-brand: window title");
			ctx.effect(() => brandStrings(ctx.locale), "vertex-brand: strings");
			// A registration bumps the locale revision, so text already on screen
			// re-renders through the wrapped lookup.
			ctx.effect(() => ctx.locale.register("vertex-brand", "en", { name: DEFAULT_NAME }), "vertex-brand: refresh");
			ctx.slots.inject("sidebar.brand.mark", () => ctx.slots.inject("sidebar.brand.name", function* () {
				yield ctx.slots.register({ name: "sidebar.brand.mark" }, VertexMark);
				yield ctx.slots.register({ name: "sidebar.brand.name" }, VertexName);
			}));
			ctx.slots.inject("conversation.hero.brand.mark", () => ctx.slots.register({ name: "conversation.hero.brand.mark" }, HeroMark));
		}
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
