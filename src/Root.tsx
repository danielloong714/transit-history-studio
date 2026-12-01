import React from 'react';
import {Composition} from 'remotion';
import city from '../examples/jishou/city.json';
import {TransitHistory} from './TransitHistory';
import {prepare} from './model';

export const Root = () => <Composition id="TransitHistory" component={TransitHistory}
  width={1280} height={720} fps={30} durationInFrames={prepare(city).duration}
  defaultProps={city} calculateMetadata={({props}) => ({durationInFrames:prepare(props).duration})}/>;
