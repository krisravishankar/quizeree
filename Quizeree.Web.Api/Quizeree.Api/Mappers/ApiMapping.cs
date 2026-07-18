using AutoMapper;
using Quizeree.Api.DTOs;
using Quizeree.Api.Models;

namespace Quizeree.Api.Mappers
{
    public class ApiMapping : Profile
    {
        public ApiMapping()
        {
            CreateMap<QuizRoom, QuizRoomDto>();

            CreateMap<AnswerDto, Answer>().ReverseMap();

            CreateMap<QuestionDto, Question>().ReverseMap();

            CreateMap<ParticipantDto, Participant>().ReverseMap();

            CreateMap<ResponseDto, Response>().ReverseMap();
        }
    }
}
