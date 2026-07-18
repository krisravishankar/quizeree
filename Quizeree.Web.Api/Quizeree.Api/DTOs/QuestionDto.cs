using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;

namespace Quizeree.Api.DTOs
{
    public class QuestionDto
    {
        public int? Id { get; set; }

        [Required]
        public string QuestionText { get; set; }

        public ICollection<AnswerDto> Answers { get; set; }
    }
}
