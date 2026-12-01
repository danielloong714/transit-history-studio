import React from 'react';
import {Composition, Sequence} from 'remotion';
import {BusDraft} from '../production/jishou/video/src/bus/BusDraft';
import {northExtensionLayout} from '../examples/jishou/northExtensionLayout';

// 负的起始帧让正式组件读到原片帧号，沿用原始事件、镜头和站名的时间关系。
const firstFilmFrame = 1170;
const endFilmFrame = 1470;

const NorthExtension = () => (
  <Sequence from={-firstFilmFrame} durationInFrames={endFilmFrame} layout="none">
    <BusDraft mode="full" layout={northExtensionLayout} />
  </Sequence>
);

export const JishouExcerptRoot = () => (
  <Composition
    id="JishouNorthExtension"
    component={NorthExtension}
    width={1920}
    height={1080}
    fps={30}
    durationInFrames={endFilmFrame - firstFilmFrame}
  />
);
