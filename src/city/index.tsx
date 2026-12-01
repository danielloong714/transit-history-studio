import React from 'react';
import {Composition, registerRoot} from 'remotion';
import example from '../../examples/film-city/city.json';
import {FilmCity} from './FilmCity';
import {prepareCity} from './model';

const CityRoot = () => <Composition id="FilmCity" component={FilmCity}
  width={1920} height={1080} fps={30} defaultProps={example} durationInFrames={prepareCity(example).duration}
  calculateMetadata={({props}) => ({durationInFrames:prepareCity(props).duration})}/>;
registerRoot(CityRoot);
