import React, { Component } from 'react';
import classes from './create-game.module.css';
import { IQuestion } from '../../interfaces/IQuestion';
import AddQuestionForm from './add-question-form/add-question-form.component';
import AddedQuestion from './added-question/added-question.component';
import { IAnswer } from '../../interfaces/IAnswer';
import { config } from '../../environments/environment.dev';
import axios from 'axios';
import CreateGameInfo from './create-game-info/create-game-info.component';
import FinishGameInfo from './finish-create-info/finish-game-info.component';
import { IQuiz } from '../../interfaces/IQuiz';
import QuestionArea from '../game/question-area/question-area.component';
import { IRoomState, TimerMode } from '../../interfaces/IRoomState';

interface ICreateGameState {
    quizData: IQuiz;
    questions: IQuestion[];
    questionToAdd: IQuestion;
    addingQuestions: boolean;
    currentQuestionIndex: number;
    timerMode: TimerMode;
    questionDuration: number;
    advancing: boolean;
    editingQuestionId: string | null;
}

class CreateGame extends Component<any, ICreateGameState> {
    emptyQuestion = {
        questionText: '',
        answers: [
            {
                answerText: '',
                isCorrect: false,
            },
            {
                answerText: '',
                isCorrect: false,
            },
            {
                answerText: '',
                isCorrect: false,
            },
            {
                answerText: '',
                isCorrect: false,
            },
        ],
    };
    constructor(props: any) {
        super(props);
        this.state = {
            quizData: {
                adminCode: 0,
                roomCode: '',
                isReady: false,
                startedAtUtc: undefined,
                stoppedAtUtc: undefined,
            },
            questions: [],
            questionToAdd: this.emptyQuestion,
            addingQuestions: false,
            currentQuestionIndex: 0,
            timerMode: 'self_paced',
            questionDuration: config.questionTime,
            advancing: false,
            editingQuestionId: null,
        };
    }

    // Display-only progress ticker (self-paced mode); kept for cleanup.
    private progressInterval?: ReturnType<typeof setInterval>;

    // Ref to the question form so clicking "Edit" on a question lower down the
    // page scrolls the form into view (otherwise the form updates off-screen).
    private formRef = React.createRef<HTMLDivElement>();

    componentDidMount = async () => {
        this.props.showLoader(true);
        try {
            const roomCode = this.props.match.params.roomCode;
            const adminCode = this.props.match.params.adminCode;
            const [questions, quizData] = await this.getGameData(
                roomCode,
                adminCode
            );

            if (quizData.stoppedAtUtc) {
                this.props.history.push(
                    `/results/${this.state.quizData.roomCode}/admin`
                );
                return;
            }

            // The timer mode / duration are not part of the room payload; read
            // them from the timer-state endpoint (issue #6/#7) so a returning
            // admin lands with the mode this room was actually configured for.
            const roomState = await this.getRoomState(roomCode);
            const timerMode: TimerMode = roomState?.timerMode ?? this.state.timerMode;
            const questionDuration =
                roomState?.questionDurationSeconds &&
                roomState.questionDurationSeconds > 0
                    ? roomState.questionDurationSeconds
                    : this.state.questionDuration;

            this.setState({
                quizData: quizData,
                questions: questions,
                addingQuestions: questions?.length > 0,
                timerMode: timerMode,
                questionDuration: questionDuration,
                currentQuestionIndex:
                    roomState?.currentQuestionIndex != null &&
                    roomState.currentQuestionIndex >= 0
                        ? roomState.currentQuestionIndex
                        : 0,
            });

            // Resume the display-only ticker if we're rejoining a running
            // self-paced game.
            if (quizData.startedAtUtc && timerMode === 'self_paced') {
                this.startProgressTimer();
            }
            this.props.hideLoader();
        } catch (err) {
            this.props.hideLoader();
            this.props.history.replace('/');
        }
    };

    componentWillUnmount = () => {
        if (this.progressInterval) {
            clearInterval(this.progressInterval);
            this.progressInterval = undefined;
        }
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

    getGameData = async (
        roomCode: string,
        adminCode: number
    ): Promise<[IQuestion[], IQuiz]> => {
        const resp = await axios.get<{
            questions: IQuestion[];
            quizRoom: IQuiz;
        }>(
            `${config.apiUrl}quizrooms/GetQuizRoomForAdmin/${roomCode}/${adminCode}`
        );
        console.log(resp);
        const questions = resp.data.questions;
        const quizData = resp.data.quizRoom;
        return [questions, quizData];
    };

    onChangeQuestion = (newValue: string) => {
        const questionToAdd = { ...this.state.questionToAdd };
        questionToAdd.questionText = newValue;
        this.setState({
            questionToAdd: questionToAdd,
        });
    };

    onChangeOption = (newValue: string, optionIndex: number) => {
        const questionToAdd = { ...this.state.questionToAdd };
        const questionAnswers = [...questionToAdd.answers];
        const questionOption = { ...questionAnswers[optionIndex] };
        questionOption.answerText = newValue;
        questionAnswers[optionIndex] = questionOption;
        questionToAdd.answers = questionAnswers;
        this.setState({
            questionToAdd: questionToAdd,
        });
    };

    onSetCorrectOption = (optionIndex: number) => {
        const questionToAdd = { ...this.state.questionToAdd };
        const questionAnswers: IAnswer[] = [...questionToAdd.answers].map(
            (answer, i) => {
                return {
                    answerText: answer.answerText,
                    isCorrect: optionIndex === i,
                };
            }
        );

        questionToAdd.answers = questionAnswers;
        this.setState({
            questionToAdd: questionToAdd,
        });
    };

    onAddQuestion = async () => {
        try {
            const questionData: IQuestion = { ...this.state.questionToAdd };
            const questionIsValid: boolean = this.validateQuestion(questionData);
            if (!questionIsValid) return;

            this.props.showLoader();

            if (this.state.editingQuestionId) {
                // Editing an existing question.
                const editingId = this.state.editingQuestionId;
                await this.updateQuestion(
                    questionData,
                    editingId,
                    this.state.quizData.roomCode
                );
                questionData.id = editingId;
                const questions = this.state.questions.map((q) =>
                    q.id === editingId ? questionData : q
                );
                this.setState({
                    questions: questions,
                    questionToAdd: this.emptyQuestion,
                    editingQuestionId: null,
                });
            } else {
                // Adding a new question.
                const questionId: string = await this.addQuestion(
                    questionData,
                    this.state.quizData.roomCode
                );
                questionData.id = questionId;
                this.setState({
                    questions: [...this.state.questions, questionData],
                    questionToAdd: this.emptyQuestion,
                });
            }
            this.props.hideLoader();
        } catch (err) {
            this.props.hideLoader();
        }
    };

    addQuestion = async (
        question: IQuestion,
        roomCode: string
    ): Promise<string> => {
        const resp = await axios.post<IQuestion>(
            `${config.apiUrl}questions/${roomCode}/PostQuestion`,
            question
        );
        console.log(resp);
        return resp.data.id as string;
    };

    updateQuestion = async (
        question: IQuestion,
        questionId: string,
        roomCode: string
    ): Promise<void> => {
        await axios.post(
            `${config.apiUrl}questions/${roomCode}/${questionId}/UpdateQuestion`,
            question
        );
    };

    onEditQuestion = (question: IQuestion) => {
        // Load the chosen question back into the form for editing.
        const copy: IQuestion = {
            id: question.id,
            questionText: question.questionText,
            answers: question.answers.map((a) => ({
                answerText: a.answerText,
                isCorrect: !!a.isCorrect,
            })),
        };
        this.setState(
            {
                questionToAdd: copy,
                editingQuestionId: question.id ?? null,
            },
            () => {
                // Bring the form into view no matter how far down the admin was.
                this.formRef.current?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start',
                });
            }
        );
    };

    onCancelEdit = () => {
        this.setState({
            questionToAdd: this.emptyQuestion,
            editingQuestionId: null,
        });
    };

    validateQuestion = (question: IQuestion) => {
        if (!question || !question.questionText.trim()) return false;

        if (
            !question.answers.every(
                (answer) => answer.answerText && answer.answerText.trim()
            )
        )
            return false;

        if (!question.answers.some((answer) => answer.isCorrect)) return false;

        return true;
    };

    onFinish = async () => {
        if (this.state.questions.length === 0) return;

        this.props.showLoader();
        try {
            await this.onAddQuestion();
            await this.readyQuiz();
            this.props.hideLoader();
            this.showFinishScreen();
        } catch (err) {
            this.props.hideLoader();
        }
    };

    onStartAddingQuestions = () => {
        this.setState({
            addingQuestions: true,
        });
    };

    showFinishScreen = () => {
        const updatedQuizData = { ...this.state.quizData };
        this.setState({
            quizData: {
                ...updatedQuizData,
                isReady: true,
            },
        });
    };

    onStartGame = async () => {
        if (this.state.quizData.startedAtUtc) return;

        this.props.showLoader();

        try {
            await axios.post(
                `${config.apiUrl}quizrooms/${this.state.quizData.roomCode}/startquiz`
            );
            const quizData = { ...this.state.quizData };
            quizData.startedAtUtc = new Date(new Date().toUTCString());
            this.setState({
                quizData: quizData,
            });

            if (this.state.timerMode === 'creator_controlled') {
                // Reveal the first question to all players; from here the creator
                // drives progress via the "Next Question" button.
                await this.advanceQuestion(0);
            } else {
                // Self-paced: players advance themselves; the creator's screen
                // just mirrors the expected progress.
                this.startProgressTimer();
            }
            this.props.hideLoader();
        } catch (err) {
            this.props.hideLoader();
        }
    };

    startProgressTimer = () => {
        if (this.progressInterval) {
            clearInterval(this.progressInterval);
        }
        this.progressInterval = setInterval(() => {
            if (this.state.currentQuestionIndex === this.state.questions.length - 1) {
                if (this.progressInterval) {
                    clearInterval(this.progressInterval);
                    this.progressInterval = undefined;
                }
                return;
            }
            this.setState(currState => {
                return {
                    currentQuestionIndex: currState.currentQuestionIndex + 1
                }
            })
        }, this.state.questionDuration * 1000);
    }

    // Creator-controlled: tell the server to move to the next (or a specific)
    // question. All players pick this up via GetRoomState polling.
    advanceQuestion = async (questionIndex?: number) => {
        const body: { adminCode: string; questionIndex?: number } = {
            adminCode: `${this.state.quizData.adminCode}`,
        };
        if (questionIndex !== undefined) {
            body.questionIndex = questionIndex;
        }
        const resp = await axios.post<{ currentQuestionIndex: number | null }>(
            `${config.apiUrl}quizrooms/${this.state.quizData.roomCode}/AdvanceQuestion`,
            body
        );
        const nextIndex = resp.data.currentQuestionIndex;
        if (nextIndex != null && nextIndex >= 0) {
            this.setState({ currentQuestionIndex: nextIndex });
        }
    };

    onNextQuestion = async () => {
        if (
            this.state.advancing ||
            this.state.currentQuestionIndex >= this.state.questions.length - 1
        ) {
            return;
        }
        this.setState({ advancing: true });
        try {
            await this.advanceQuestion();
        } finally {
            this.setState({ advancing: false });
        }
    };

    onChangeTimerMode = (mode: TimerMode) => {
        this.setState({ timerMode: mode });
    };

    onChangeQuestionDuration = (e: any) => {
        const value = Number(e.target.value);
        this.setState({
            questionDuration:
                Number.isFinite(value) && value > 0 ? value : config.questionTime,
        });
    };

    onStopGame = async () => {
        if (this.state.quizData.stoppedAtUtc) {
            return;
        }

        this.props.showLoader();

        try {
            await axios.post(
                `${config.apiUrl}quizrooms/${this.state.quizData.roomCode}/stopquiz`
            );
            const quizData = { ...this.state.quizData };
            quizData.stoppedAtUtc = new Date(new Date().toUTCString());
            this.setState(
                {
                    quizData: quizData,
                },
                () => {
                    this.props.hideLoader();
                    this.props.history.push(
                        `/results/${this.state.quizData.roomCode}/admin`
                    );
                }
            );
        } catch (err) {
            this.props.hideLoader();
        }
    };

    readyQuiz = async () => {
        if (this.state.quizData.isReady) return;
        await axios.post(
            `${config.apiUrl}quizrooms/${this.state.quizData.roomCode}/readyquiz`,
            {
                timerMode: this.state.timerMode,
                questionDurationSeconds: this.state.questionDuration,
            }
        );
        const quizData = { ...this.state.quizData };
        quizData.isReady = true;
        this.setState({
            quizData: quizData,
        });
    };

    render() {

        let createGameArea = (
            <CreateGameInfo
                roomCode={this.state.quizData.roomCode}
                startAddingQuestions={this.onStartAddingQuestions}
            />
        );

        if (this.state.addingQuestions && !this.state.quizData.isReady) {
            let addedQuestions = null;

            if (this.state.questions && this.state.questions.length > 0) {
                addedQuestions = this.state.questions.map((question, i) => {
                    return (
                        <AddedQuestion
                            key={question.id ? question.id : i}
                            question={question}
                            questionNumber={i + 1}
                            onEdit={this.onEditQuestion}
                        />
                    );
                });
            }
            
            createGameArea = (
                <React.Fragment>
                    <div className={classes.createGameHeader}>
                        Room Code: {this.state.quizData.roomCode}
                        <button
                            onClick={this.onFinish}
                            className={[
                                classes.finishButton,
                                'button clear-button large-button',
                            ].join(' ')}
                        >
                            Finish
                        </button>
                    </div>
                    <div className={classes.createGameContent}>
                        <div className={classes.timerModeSelector}>
                            <div className={classes.timerModeTitle}>Timer Mode</div>
                            <label className={classes.timerModeOption}>
                                <input
                                    type="radio"
                                    name="timerMode"
                                    checked={this.state.timerMode === 'self_paced'}
                                    onChange={() => this.onChangeTimerMode('self_paced')}
                                />
                                <span>
                                    <strong>Self-paced</strong> &ndash; each player has
                                    their own countdown and auto-advances.
                                </span>
                            </label>
                            <label className={classes.timerModeOption}>
                                <input
                                    type="radio"
                                    name="timerMode"
                                    checked={this.state.timerMode === 'creator_controlled'}
                                    onChange={() =>
                                        this.onChangeTimerMode('creator_controlled')
                                    }
                                />
                                <span>
                                    <strong>Creator-controlled</strong> &ndash; you advance
                                    every player together with a <em>Next Question</em>{' '}
                                    button.
                                </span>
                            </label>
                            <div className={classes.timerDurationRow}>
                                <label htmlFor="questionDuration">
                                    Seconds per question:
                                </label>
                                <input
                                    id="questionDuration"
                                    className="input"
                                    type="number"
                                    min={1}
                                    value={this.state.questionDuration}
                                    onChange={this.onChangeQuestionDuration}
                                />
                            </div>
                        </div>
                        <div ref={this.formRef}>
                            {this.state.editingQuestionId && (
                                <div
                                    style={{
                                        background: 'rgba(0, 134, 134, 0.12)',
                                        color: 'rgb(0, 105, 105)',
                                        border: '1px solid rgb(0, 134, 134)',
                                        borderRadius: '8px',
                                        padding: '10px 16px',
                                        marginBottom: '14px',
                                        fontWeight: 600,
                                    }}
                                >
                                    Editing Question{' '}
                                    {this.state.questions.findIndex(
                                        (q) => q.id === this.state.editingQuestionId
                                    ) + 1}{' '}
                                    &mdash; update it below and click Save Changes.
                                </div>
                            )}
                            <AddQuestionForm
                                question={this.state.questionToAdd}
                                questionChange={this.onChangeQuestion}
                                optionChange={this.onChangeOption}
                                setCorrectOption={this.onSetCorrectOption}
                            />
                            <div className={classes.addQuestion}>
                                <button
                                    className="button clear-button"
                                    onClick={this.onAddQuestion}
                                >
                                    {this.state.editingQuestionId
                                        ? 'Save Changes'
                                        : '+ Add Question'}
                                </button>
                                {this.state.editingQuestionId && (
                                    <button
                                        className="button clear-button"
                                        onClick={this.onCancelEdit}
                                    >
                                        Cancel
                                    </button>
                                )}
                            </div>
                        </div>
                        {addedQuestions}
                    </div>
                </React.Fragment>
            );
        }

        if (this.state.quizData.isReady) {
            createGameArea = (
                <React.Fragment>
                    <FinishGameInfo
                        adminCode={this.state.quizData.adminCode as number}
                        roomCode={this.state.quizData.roomCode}
                        startGame={this.onStartGame}
                        stopGame={this.onStopGame}
                        hasGameStarted={!!this.state.quizData.startedAtUtc}
                    />
                </React.Fragment>
            );
        }

        let currentQuestion = null;

        if (this.state.quizData.startedAtUtc) {
            currentQuestion = (
                <div className={classes.currentQuestion}>
                    <div style={{ color: 'green', fontWeight: 'bold', fontSize: '2rem', marginBottom: '-50px', textAlign: 'center' }}>
                        Current Question <small>({this.state.currentQuestionIndex + 1} of {this.state.questions.length})</small>
                    </div>
                    <QuestionArea questionNumber={0}
                        selectOption={() => { }}
                        question={this.state.questions[this.state.currentQuestionIndex]}
                        selectedOption={'none'} timer={0} />
                    {this.state.timerMode === 'creator_controlled' ? (
                        <div className={classes.nextQuestionArea}>
                            {this.state.currentQuestionIndex <
                            this.state.questions.length - 1 ? (
                                <button
                                    className="button primary-button large-button"
                                    onClick={this.onNextQuestion}
                                    disabled={this.state.advancing}
                                >
                                    Next Question
                                </button>
                            ) : (
                                <p>
                                    This is the last question. Press{' '}
                                    <strong>Stop Game</strong> when everyone is done.
                                </p>
                            )}
                        </div>
                    ) : null}
                </div>
            )
        }

        return (
            <div className={classes.createGame}>
                <div className={classes.createGameContainer}>
                    {createGameArea}
                    {currentQuestion}
                </div>
            </div>
        );
    }
}

export default CreateGame;
