import React from 'react';
import {Composition, registerRoot} from 'remotion';
import {BusDraft, scheduleFor} from './bus/BusDraft';

const format = {width:1920, height:1080, fps:30, durationInFrames:scheduleFor('full').total};
registerRoot(() => <>
  <Composition id="BusDraft" component={BusDraft} {...format} defaultProps={{mode:'full' as const}}/>
  <Composition id="CamProbe" component={BusDraft} {...format} defaultProps={{mode:'full' as const, probe:true}}/>
</>);
