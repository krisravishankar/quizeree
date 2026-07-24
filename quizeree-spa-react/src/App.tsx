import React, { useState } from 'react';
import './App.css';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import Game from './areas/game/game.component';
import CreateGame from './areas/create-game/create-game.component';
import Welcome from './areas/welcome/welcome.component';
import Results from './areas/results/results.component';
import Solution from './areas/solution/solution.component';
import Facilitator from './areas/facilitator/facilitator.component';
import LoadingScreen from './common/loading-screen/loading-screen.component';
import Credits from './common/credits/credits.component';
import { withRouter } from './common/with-router';

const GameRoute = withRouter(Game);
const CreateGameRoute = withRouter(CreateGame);
const ResultsRoute = withRouter(Results);
const SolutionRoute = withRouter(Solution);
const FacilitatorRoute = withRouter(Facilitator);
const WelcomeRoute = withRouter(Welcome);

function App() {
    const [loaderDetails, setLoaderDetails] = useState({
        isShown: false,
        hideContent: false
    });
    const onToggleLoader = (show: boolean, hideContent: boolean = false) => {
        setLoaderDetails({
            isShown: show,
            hideContent: hideContent
        });
    };

    const childProps = {
        showLoader: (hideContent: boolean) => { onToggleLoader(true, hideContent) },
        hideLoader: () => { onToggleLoader(false) }
    }

    return (

        <React.Fragment>
            <BrowserRouter>
                <Routes>
                    <Route path="/game/:id/:username" element={<GameRoute {...childProps} />} />
                    <Route path="/create-game/:roomCode/:adminCode" element={<CreateGameRoute {...childProps} />} />
                    <Route path="/results/:id/:username" element={<ResultsRoute {...childProps} />} />
                    <Route path="/solution/:id/:username" element={<SolutionRoute {...childProps} />} />
                    <Route path="/facilitator/:roomCode/:adminCode" element={<FacilitatorRoute {...childProps} />} />
                    <Route path="/:roomCode" element={<WelcomeRoute {...childProps} />} />
                    <Route path="/" element={<WelcomeRoute {...childProps} />} />
                </Routes>
            </BrowserRouter>
            <LoadingScreen show={loaderDetails.isShown} hideContent={loaderDetails.hideContent} />
            <Credits />
        </React.Fragment>
    );
}

export default App;
