import React, { Component } from 'react';
import classes from './game.module.css';
import { IQuiz } from '../../interfaces/IQuiz';
import WaitingArea from './waiting-area/waiting-area.component';
import { IQuestion } from '../../interfaces/IQuestion';
import QuestionArea from './question-area/question-area.component';
import GameOver from './game-over/game-over.component';
import axios from 'axios';
import { config } from '../../environments/environment.dev';
import { IRoomState, TimerMode } from '../../interfaces/IRoomState';

type GameState = {
    gameData?: IQuiz;
    currentQuestion?: IQuestion;
    currentTimer: number;
    currentOptionSelected: string;
    gameOver: boolean;
    username: string;
    gameStarted: boolean;
    timerMode: TimerMode;
    questionDuration: number;
};

class Game extends Component<any, GameState> {
    // Interval handles kept off state so they can be cleared on unmount.
    private waitInterval?: ReturnType<typeof setInterval>;
    private timerInterval?: ReturnType<typeof setInterval>;
    private pollInterval?: ReturnType<typeof setInterval>;
    // Whether we've already locked onto a server-driven question. Guards against
    // recording a spurious "miss" when a late joiner first jumps to the active
    // question (they never saw the earlier ones).
    private syncedOnce = false;

    constructor(props: any) {
        super(props);
        this.state = {
            gameData: undefined,
            currentQuestion: undefined,
            currentTimer: config.questionTime,
            currentOptionSelected: '',
            gameOver: false,
            username: '',
            gameStarted: false,
            timerMode: 'self_paced',
            questionDuration: config.questionTime,
        };
    }

    componentDidMount = async () => {
        const roomCode = this.props.match.params.id;
        const userName = this.props.match.params.username;
        const gameData = await this.getGameData(roomCode, userName);

        // The room's timer mode is not part of the room payload; fetch it from
        // the dedicated timer-state endpoint (issue #6/#7).
        const roomState = await this.getRoomState(roomCode);
        const timerMode: TimerMode = roomState?.timerMode ?? 'self_paced';
        const questionDuration =
            roomState?.questionDurationSeconds && roomState.questionDurationSeconds > 0
                ? roomState.questionDurationSeconds
                : config.questionTime;

        const gameStarted = !!gameData.startedAtUtc;
        const gameOver = !!gameData.stoppedAtUtc || !gameData.questions?.length;
        const questions = gameData.questions as IQuestion[];
        this.setState(
            {
                gameData: gameData,
                currentQuestion: questions[0],
                currentOptionSelected: '',
                currentTimer: questionDuration,
                username: userName,
                gameStarted: gameStarted,
                gameOver: gameOver,
                timerMode: timerMode,
                questionDuration: questionDuration,
            },
            () => {
                if (timerMode === 'creator_controlled') {
                    // The server drives the active question; players stay in sync
                    // by polling and never auto-advance.
                    this.startCreatorControlledSync(roomCode);
                } else {
                    // Self-paced: per-client countdown + auto-advance.
                    this.checkIfGameStarted(roomCode);
                }
            }
        );
    };

    componentWillUnmount = () => {
        this.clearWait();
        this.clearTimer();
        this.clearPoll();
    };

    clearWait = () => {
        if (this.waitInterval) {
            clearInterval(this.waitInterval);
            this.waitInterval = undefined;
        }
    };

    clearTimer = () => {
        if (this.timerInterval) {
            clearInterval(this.timerInterval);
            this.timerInterval = undefined;
        }
    };

    clearPoll = () => {
        if (this.pollInterval) {
            clearInterval(this.pollInterval);
            this.pollInterval = undefined;
        }
    };

    getGameData = async (
        roomCode: string,
        userName: string
    ): Promise<IQuiz> => {
        const resp = await axios.get<{
            quizRoom: IQuiz;
            questions: IQuestion[];
        }>(`${config.apiUrl}quizrooms/${roomCode}/${userName}`);

        const quizFound: IQuiz = resp.data.quizRoom;
        quizFound.questions = resp.data.questions;
        return quizFound;
    };

    getRoomState = async (
        roomCode: string
    ): Promise<IRoomState | undefined> => {
        try {
            const resp = await axios.get<IRoomState>(
                `${config.apiUrl}quizrooms/${roomCode}/GetRoomState`
            );
            return resp.data;
        } catch (err) {
            return undefined;
        }
    };

    // --- Self-paced mode -----------------------------------------------------

    checkIfGameStarted = async (roomCode: string) => {
        if (this.state.gameStarted) {
            this.beginTimer();
            return;
        }
        this.waitInterval = setInterval(async () => {
            const resp = await axios.get(
                `${config.apiUrl}QuizRooms/${roomCode}/IsQuizActive`
            );
            if (resp && resp.data) {
                this.clearWait();
                this.setState({
                    gameStarted: true,
                });
                this.beginTimer();
            }
        }, 5000);
    };

    beginTimer = () => {
        this.clearTimer();
        this.timerInterval = setInterval(() => {
            if (this.state.currentTimer === 0) {
                this.clearTimer();
                this.onNextQuestion();
                return;
            }
            this.setState((currState) => {
                return {
                    currentTimer: currState.currentTimer - 1,
                };
            });
        }, 1000);
    };

    onNextQuestion = () => {
        if (!this.state.currentOptionSelected) {
            this.saveResponse(this.state.currentQuestion?.id as string);
        }
        const currentQuestionIndex: number = this.state.gameData?.questions?.findIndex(
            (q) => q.id === this.state.currentQuestion?.id
        ) as number;
        if (
            currentQuestionIndex ===
            (this.state.gameData?.questions?.length as number) - 1
        ) {
            this.setState({
                gameOver: true,
            });
            return;
        }
        this.setState((currState) => {
            const questions = currState.gameData?.questions || [];
            if (!questions.length) {
                return { ...currState };
            }
            return {
                currentQuestion: questions[currentQuestionIndex + 1],
                currentTimer: currState.questionDuration,
                currentOptionSelected: '',
            };
        });
        this.beginTimer();
    };

    // --- Creator-controlled mode ---------------------------------------------

    startCreatorControlledSync = (roomCode: string) => {
        // A local 1s ticker keeps the countdown smooth between polls; it never
        // auto-advances — the server decides when the question changes.
        this.clearTimer();
        this.timerInterval = setInterval(() => {
            this.setState((currState) => ({
                currentTimer: Math.max(0, currState.currentTimer - 1),
            }));
        }, 1000);

        const poll = () => this.syncFromServer(roomCode);
        poll();
        this.pollInterval = setInterval(poll, 2000);
    };

    syncFromServer = async (roomCode: string) => {
        const rs = await this.getRoomState(roomCode);
        if (!rs) {
            return;
        }

        if (rs.stoppedAtUtc) {
            this.endCreatorGame();
            return;
        }

        // Not started yet (or no question revealed): keep showing the waiting
        // area until the creator advances to the first question.
        if (!rs.isActive || rs.currentQuestionIndex === null) {
            return;
        }

        const questions = this.state.gameData?.questions || [];
        const serverIndex = rs.currentQuestionIndex;
        if (serverIndex >= questions.length) {
            this.endCreatorGame();
            return;
        }

        const duration =
            rs.questionDurationSeconds && rs.questionDurationSeconds > 0
                ? rs.questionDurationSeconds
                : this.state.questionDuration;

        let remaining = duration;
        if (rs.currentQuestionStartedAtUtc) {
            const startedAt = new Date(rs.currentQuestionStartedAtUtc).getTime();
            const elapsed = Math.floor((Date.now() - startedAt) / 1000);
            remaining = Math.max(0, duration - elapsed);
        }

        const currentIndex = this.state.currentQuestion
            ? questions.findIndex(
                  (q) => q.id === this.state.currentQuestion?.id
              )
            : -1;

        if (serverIndex !== currentIndex || !this.state.gameStarted) {
            // The creator advanced (also covers late joiners jumping straight to
            // the active question). Save an unanswered response for the question
            // we're leaving so the score reflects a miss -- but only once we've
            // actually locked onto the live question (skips a late joiner's
            // initial jump past questions they never saw).
            if (
                this.syncedOnce &&
                currentIndex >= 0 &&
                serverIndex !== currentIndex &&
                !this.state.currentOptionSelected
            ) {
                this.saveResponse(this.state.currentQuestion?.id as string);
            }
            this.syncedOnce = true;
            this.setState({
                gameStarted: true,
                currentQuestion: questions[serverIndex],
                currentOptionSelected: '',
                currentTimer: remaining,
                questionDuration: duration,
            });
        } else {
            // Same question: re-sync the timer to the server clock.
            this.setState({
                currentTimer: remaining,
                questionDuration: duration,
            });
        }
    };

    endCreatorGame = () => {
        this.clearTimer();
        this.clearPoll();
        this.setState({ gameOver: true });
    };

    // --- Shared --------------------------------------------------------------

    onSelectOption = async (questionId: string, optionId: string) => {
        if (this.state.currentOptionSelected) {
            return;
        }
        this.setState({
            currentOptionSelected: optionId,
        });
        await this.saveResponse(questionId, optionId);
    };

    saveResponse = async (questionId: string, optionId?: string) => {
        const body = {
            questionId,
            answerId: optionId,
            responseTime: this.state.questionDuration - this.state.currentTimer,
        };
        await axios.post(
            `${config.apiUrl}responses/${this.state.gameData?.roomCode}/${this.state.username}/postResponse`,
            body
        );
        return;
    };

    onManualNext = () => {
        // Self-paced only: once the player has answered, let them jump straight
        // to the next question instead of waiting out the countdown.
        this.clearTimer();
        this.onNextQuestion();
    };

    onViewResults = () => {
        this.props.history.push(
            `/results/${this.state.gameData?.roomCode}/${this.state.username}`
        );
    };

    render() {
        let gameArea = <WaitingArea />;
        let nextButton = null;

        if (this.state.gameStarted && !this.state.gameOver) {
            gameArea = (
                <QuestionArea
                    timer={this.state.currentTimer}
                    duration={this.state.questionDuration}
                    question={this.state.currentQuestion}
                    selectOption={this.onSelectOption}
                    selectedOption={this.state.currentOptionSelected}
                    questionNumber={0}
                />
            );

            // Self-paced: after answering, offer an immediate advance.
            if (
                this.state.timerMode === 'self_paced' &&
                this.state.currentOptionSelected
            ) {
                const questions = this.state.gameData?.questions || [];
                const idx = questions.findIndex(
                    (q) => q.id === this.state.currentQuestion?.id
                );
                const isLast = idx === questions.length - 1;
                nextButton = (
                    <div
                        style={{ textAlign: 'center', marginTop: '25px' }}
                    >
                        <button
                            className="button large-button primary-button"
                            onClick={this.onManualNext}
                        >
                            {isLast ? 'Finish' : 'Next Question →'}
                        </button>
                    </div>
                );
            }
        }

        if (this.state.gameOver) {
            gameArea = <GameOver viewResults={this.onViewResults} />;
        }

        return (
            <div className={classes.game}>
                <div className={classes.gameContainer}>
                    {gameArea}
                    {nextButton}
                </div>
            </div>
        );
    }
}

export default Game;
