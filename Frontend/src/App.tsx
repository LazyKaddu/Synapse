import { useState } from 'react';
import Game from './ui/screens/Game.tsx';
import Home from './ui/screens/Home.tsx';

function App() {
  const [screen, setScreen] = useState<'home' | 'game'>('home');

  if (screen === 'game') {
    return <Game />;
  }

  return <Home onStartGame={() => setScreen('game')} />;
}

export default App;
