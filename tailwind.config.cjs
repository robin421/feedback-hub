module.exports = {
  content: ['./src/index.js'],
  darkMode: 'media',
  theme: { extend: {
    colors: { brand: {
      50:'#eff6ff',100:'#dbeafe',200:'#bfdbfe',500:'#3b82f6',
      600:'#2563eb',700:'#1d4ed8',800:'#1e40af',900:'#1e3a8a'
    }},
    fontFamily: {
      sans: ['-apple-system','BlinkMacSystemFont','"SF Pro Text"','"SF Pro Display"','"PingFang SC"','"Segoe UI"','Roboto','Helvetica','Arial','sans-serif'],
      mono: ['ui-monospace','SFMono-Regular','Menlo','Monaco','Consolas','monospace']
    }
  }}
};
