import {Config} from '@remotion/cli/config';

// 与吉首正片在编码 H.264 之前使用相同的浏览器画帧采样质量。
Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(95);
